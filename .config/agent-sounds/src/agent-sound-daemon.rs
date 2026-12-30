use std::collections::HashMap;
use std::env;
use std::ffi::c_void;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

const SAMPLE_RATE: f64 = 48_000.0;
const CHANNELS: u32 = 2;
const MAX_VOICES: usize = 8;
const MAX_DECODE_FRAMES: usize = 48_000 * 15;
const IDLE_SILENT_FRAMES: u64 = 48_000 * 4;
const WORKER_IDLE_POLL: Duration = Duration::from_millis(200);
const CALLBACK_STALL_MS: u64 = 2_000;
const STAT_TTL: Duration = Duration::from_secs(5);
const SILENCE_THRESHOLD: f32 = 1e-5;
const SILENCE_TAIL_SAMPLES: usize = 2_400 * CHANNELS as usize;
const LISTEN_ADDR: &str = "127.0.0.1:47123";

const K_AUDIO_FILE_MP3_TYPE: u32 = u32::from_be_bytes(*b"MPG3");
const K_AUDIO_FILE_AIFF_TYPE: u32 = u32::from_be_bytes(*b"AIFF");
const K_AUDIO_FORMAT_LINEAR_PCM: u32 = u32::from_be_bytes(*b"lpcm");
const K_AUDIO_FORMAT_FLAG_IS_FLOAT: u32 = 1 << 0;
const K_AUDIO_FORMAT_FLAG_IS_PACKED: u32 = 1 << 3;
const K_EXT_AUDIO_FILE_PROPERTY_CLIENT_DATA_FORMAT: u32 = u32::from_be_bytes(*b"cfmt");

const K_AUDIO_UNIT_TYPE_OUTPUT: u32 = u32::from_be_bytes(*b"auou");
const K_AUDIO_UNIT_SUBTYPE_DEFAULT_OUTPUT: u32 = u32::from_be_bytes(*b"def ");
const K_AUDIO_UNIT_MANUFACTURER_APPLE: u32 = u32::from_be_bytes(*b"appl");
const K_AUDIO_UNIT_PROPERTY_STREAM_FORMAT: u32 = 8;
const K_AUDIO_UNIT_PROPERTY_SET_RENDER_CALLBACK: u32 = 23;
const K_AUDIO_UNIT_SCOPE_INPUT: u32 = 1;
const K_AUDIO_UNIT_RENDER_ACTION_OUTPUT_IS_SILENCE: u32 = 1 << 4;

const K_AUDIO_OBJECT_SYSTEM_OBJECT: u32 = 1;
const K_AUDIO_HARDWARE_PROPERTY_DEFAULT_OUTPUT_DEVICE: u32 = u32::from_be_bytes(*b"dOut");
const K_AUDIO_OBJECT_PROPERTY_SCOPE_GLOBAL: u32 = u32::from_be_bytes(*b"glob");
const K_AUDIO_OBJECT_PROPERTY_ELEMENT_MAIN: u32 = 0;

type OsStatus = i32;
type AudioFileId = *mut c_void;
type ExtAudioFileRef = *mut c_void;
type AudioComponent = *mut c_void;
type AudioComponentInstance = *mut c_void;
type AudioObjectId = u32;

static AUDIO_EPOCH: OnceLock<Instant> = OnceLock::new();
static LAST_CALLBACK_MS: AtomicU64 = AtomicU64::new(0);
static OUTPUT_DEVICE_CHANGED: AtomicBool = AtomicBool::new(false);

fn monotonic_ms() -> u64 {
    let epoch = *AUDIO_EPOCH.get_or_init(Instant::now);
    Instant::now()
        .saturating_duration_since(epoch)
        .as_millis()
        .min(u128::from(u64::MAX - 1)) as u64
        + 1
}

#[repr(C)]
#[derive(Clone, Copy)]
struct AudioStreamBasicDescription {
    sample_rate: f64,
    format_id: u32,
    format_flags: u32,
    bytes_per_packet: u32,
    frames_per_packet: u32,
    bytes_per_frame: u32,
    channels_per_frame: u32,
    bits_per_channel: u32,
    reserved: u32,
}

#[repr(C)]
struct AudioBuffer {
    number_channels: u32,
    data_byte_size: u32,
    data: *mut c_void,
}

#[repr(C)]
struct AudioBufferList {
    number_buffers: u32,
    buffers: [AudioBuffer; 1],
}

#[repr(C)]
struct AudioComponentDescription {
    component_type: u32,
    component_sub_type: u32,
    component_manufacturer: u32,
    component_flags: u32,
    component_flags_mask: u32,
}

#[repr(C)]
struct AURenderCallbackStruct {
    input_proc: extern "C" fn(
        *mut c_void,
        *mut u32,
        *const c_void,
        u32,
        u32,
        *mut AudioBufferList,
    ) -> OsStatus,
    input_proc_ref_con: *mut c_void,
}

#[repr(C)]
struct AudioObjectPropertyAddress {
    selector: u32,
    scope: u32,
    element: u32,
}

#[link(name = "AudioToolbox", kind = "framework")]
extern "C" {
    fn AudioFileOpenWithCallbacks(
        in_client_data: *mut c_void,
        in_read_func: extern "C" fn(*mut c_void, i64, u32, *mut c_void, *mut u32) -> OsStatus,
        in_write_func: *const c_void,
        in_get_size_func: extern "C" fn(*mut c_void) -> i64,
        in_set_size_func: *const c_void,
        in_file_type_hint: u32,
        out_audio_file: *mut AudioFileId,
    ) -> OsStatus;
    fn AudioFileClose(in_audio_file: AudioFileId) -> OsStatus;

    fn ExtAudioFileWrapAudioFileID(
        in_file_id: AudioFileId,
        in_for_writing: u8,
        out_ext_audio_file: *mut ExtAudioFileRef,
    ) -> OsStatus;
    fn ExtAudioFileSetProperty(
        in_ext_audio_file: ExtAudioFileRef,
        in_property_id: u32,
        in_property_data_size: u32,
        in_property_data: *const c_void,
    ) -> OsStatus;
    fn ExtAudioFileRead(
        in_ext_audio_file: ExtAudioFileRef,
        io_number_frames: *mut u32,
        io_data: *mut AudioBufferList,
    ) -> OsStatus;
    fn ExtAudioFileDispose(in_ext_audio_file: ExtAudioFileRef) -> OsStatus;

    fn AudioComponentFindNext(
        in_component: AudioComponent,
        in_desc: *const AudioComponentDescription,
    ) -> AudioComponent;
    fn AudioComponentInstanceNew(
        in_component: AudioComponent,
        out_instance: *mut AudioComponentInstance,
    ) -> OsStatus;
    fn AudioComponentInstanceDispose(in_instance: AudioComponentInstance) -> OsStatus;
    fn AudioUnitSetProperty(
        in_unit: AudioComponentInstance,
        in_id: u32,
        in_scope: u32,
        in_element: u32,
        in_data: *const c_void,
        in_data_size: u32,
    ) -> OsStatus;
    fn AudioUnitInitialize(in_unit: AudioComponentInstance) -> OsStatus;
    fn AudioUnitUninitialize(in_unit: AudioComponentInstance) -> OsStatus;
    fn AudioOutputUnitStart(ci: AudioComponentInstance) -> OsStatus;
    fn AudioOutputUnitStop(ci: AudioComponentInstance) -> OsStatus;
}

#[link(name = "CoreAudio", kind = "framework")]
extern "C" {
    fn AudioObjectAddPropertyListener(
        in_object_id: AudioObjectId,
        in_address: *const AudioObjectPropertyAddress,
        in_listener: extern "C" fn(
            AudioObjectId,
            u32,
            *const AudioObjectPropertyAddress,
            *mut c_void,
        ) -> OsStatus,
        in_client_data: *mut c_void,
    ) -> OsStatus;
}

extern "C" fn default_output_device_listener(
    _object_id: AudioObjectId,
    _num_addresses: u32,
    _addresses: *const AudioObjectPropertyAddress,
    _client_data: *mut c_void,
) -> OsStatus {
    OUTPUT_DEVICE_CHANGED.store(true, Ordering::Release);
    0
}

fn register_default_output_listener() {
    let address = AudioObjectPropertyAddress {
        selector: K_AUDIO_HARDWARE_PROPERTY_DEFAULT_OUTPUT_DEVICE,
        scope: K_AUDIO_OBJECT_PROPERTY_SCOPE_GLOBAL,
        element: K_AUDIO_OBJECT_PROPERTY_ELEMENT_MAIN,
    };
    unsafe {
        let _ = AudioObjectAddPropertyListener(
            K_AUDIO_OBJECT_SYSTEM_OBJECT,
            &address,
            default_output_device_listener,
            ptr::null_mut(),
        );
    }
}

fn pcm_format() -> AudioStreamBasicDescription {
    AudioStreamBasicDescription {
        sample_rate: SAMPLE_RATE,
        format_id: K_AUDIO_FORMAT_LINEAR_PCM,
        format_flags: K_AUDIO_FORMAT_FLAG_IS_FLOAT | K_AUDIO_FORMAT_FLAG_IS_PACKED,
        bytes_per_packet: CHANNELS * 4,
        frames_per_packet: 1,
        bytes_per_frame: CHANNELS * 4,
        channels_per_frame: CHANNELS,
        bits_per_channel: 32,
        reserved: 0,
    }
}

struct MemoryCursor<'a> {
    bytes: &'a [u8],
}

extern "C" fn memory_read_proc(
    client_data: *mut c_void,
    position: i64,
    request_count: u32,
    buffer: *mut c_void,
    actual_count: *mut u32,
) -> OsStatus {
    let cursor = unsafe { &*(client_data as *const MemoryCursor<'_>) };
    if position < 0 {
        unsafe { *actual_count = 0 };
        return 0;
    }
    let offset = position as usize;
    if offset >= cursor.bytes.len() {
        unsafe { *actual_count = 0 };
        return 0;
    }
    let count = (request_count as usize).min(cursor.bytes.len() - offset);
    unsafe {
        ptr::copy_nonoverlapping(cursor.bytes.as_ptr().add(offset), buffer.cast::<u8>(), count);
        *actual_count = count as u32;
    }
    0
}

extern "C" fn memory_size_proc(client_data: *mut c_void) -> i64 {
    let cursor = unsafe { &*(client_data as *const MemoryCursor<'_>) };
    cursor.bytes.len() as i64
}

fn decode_audio_bytes(bytes: &[u8], file_type_hint: u32, gain: f32) -> Result<Vec<f32>, String> {
    let mut cursor = MemoryCursor { bytes };
    let mut audio_file: AudioFileId = ptr::null_mut();
    let status = unsafe {
        AudioFileOpenWithCallbacks(
            (&mut cursor as *mut MemoryCursor<'_>).cast::<c_void>(),
            memory_read_proc,
            ptr::null(),
            memory_size_proc,
            ptr::null(),
            file_type_hint,
            &mut audio_file,
        )
    };
    if status != 0 || audio_file.is_null() {
        return Err(format!("AudioFileOpenWithCallbacks failed ({status})"));
    }

    let mut ext_file: ExtAudioFileRef = ptr::null_mut();
    let wrap_status = unsafe { ExtAudioFileWrapAudioFileID(audio_file, 0, &mut ext_file) };
    if wrap_status != 0 || ext_file.is_null() {
        unsafe { AudioFileClose(audio_file) };
        return Err(format!("ExtAudioFileWrapAudioFileID failed ({wrap_status})"));
    }

    let fmt = pcm_format();
    let prop_status = unsafe {
        ExtAudioFileSetProperty(
            ext_file,
            K_EXT_AUDIO_FILE_PROPERTY_CLIENT_DATA_FORMAT,
            std::mem::size_of::<AudioStreamBasicDescription>() as u32,
            (&fmt as *const AudioStreamBasicDescription).cast::<c_void>(),
        )
    };
    if prop_status != 0 {
        unsafe {
            ExtAudioFileDispose(ext_file);
            AudioFileClose(audio_file);
        }
        return Err(format!("ExtAudioFileSetProperty failed ({prop_status})"));
    }

    let mut pcm = Vec::with_capacity(bytes.len().saturating_mul(8).min(MAX_DECODE_FRAMES * 2));
    let mut chunk = vec![0.0_f32; 4096 * CHANNELS as usize];
    let mut decoded_frames = 0usize;
    let mut read_err = None;
    while decoded_frames < MAX_DECODE_FRAMES {
        let mut frames = (MAX_DECODE_FRAMES - decoded_frames).min(4096) as u32;
        let mut abl = AudioBufferList {
            number_buffers: 1,
            buffers: [AudioBuffer {
                number_channels: CHANNELS,
                data_byte_size: (frames as usize * CHANNELS as usize * std::mem::size_of::<f32>())
                    as u32,
                data: chunk.as_mut_ptr().cast::<c_void>(),
            }],
        };
        let status = unsafe { ExtAudioFileRead(ext_file, &mut frames, &mut abl) };
        if status != 0 {
            read_err = Some(format!("ExtAudioFileRead failed ({status})"));
            break;
        }
        if frames == 0 {
            break;
        }
        let samples = frames as usize * CHANNELS as usize;
        pcm.extend_from_slice(&chunk[..samples]);
        decoded_frames += frames as usize;
    }

    unsafe {
        ExtAudioFileDispose(ext_file);
        AudioFileClose(audio_file);
    }

    if let Some(err) = read_err {
        return Err(err);
    }
    if pcm.is_empty() {
        return Err("empty decoded audio".to_owned());
    }
    if (gain - 1.0).abs() > f32::EPSILON {
        for s in &mut pcm {
            *s *= gain;
        }
    }
    if let Some(last_audible) = pcm.iter().rposition(|&s| s.abs() >= SILENCE_THRESHOLD) {
        let target = last_audible
            .saturating_add(1)
            .saturating_add(SILENCE_TAIL_SAMPLES)
            .min(pcm.len());
        let aligned = target - (target % CHANNELS as usize);
        if aligned >= CHANNELS as usize * 1024 {
            pcm.truncate(aligned);
            pcm.shrink_to_fit();
        }
    }
    Ok(pcm)
}

struct Voice {
    pcm: Arc<Vec<f32>>,
    cursor: usize,
}

struct MixerState {
    voices: [Option<Voice>; MAX_VOICES],
    retired: [Option<Arc<Vec<f32>>>; MAX_VOICES],
    silent_frames: u64,
    running: bool,
}

impl MixerState {
    fn empty() -> Self {
        Self {
            voices: std::array::from_fn(|_| None),
            retired: std::array::from_fn(|_| None),
            silent_frames: 0,
            running: false,
        }
    }

    fn take_retired(&mut self) -> [Option<Arc<Vec<f32>>>; MAX_VOICES] {
        std::array::from_fn(|i| self.retired[i].take())
    }

    fn retire_pcm(&mut self, pcm: Arc<Vec<f32>>) {
        if let Some(slot) = self.retired.iter_mut().find(|slot| slot.is_none()) {
            *slot = Some(pcm);
        }
    }

    fn push_voice(&mut self, pcm: Arc<Vec<f32>>) -> Option<Voice> {
        self.silent_frames = 0;
        if let Some(slot) = self.voices.iter_mut().find(|slot| slot.is_none()) {
            *slot = Some(Voice { pcm, cursor: 0 });
            return None;
        }
        let steal_index = self
            .voices
            .iter()
            .enumerate()
            .max_by_key(|(_, voice)| voice.as_ref().map_or(usize::MAX, |v| v.cursor))
            .map_or(0, |(index, _)| index);
        self.voices[steal_index].replace(Voice { pcm, cursor: 0 })
    }

    fn mix_into(&mut self, out: &mut [f32]) -> bool {
        out.fill(0.0);
        let mut active = false;
        let mut finished: [Option<Arc<Vec<f32>>>; MAX_VOICES] = std::array::from_fn(|_| None);
        let mut finished_len = 0usize;
        for slot in &mut self.voices {
            let Some(voice) = slot.as_mut() else {
                continue;
            };
            let remaining = voice.pcm.len().saturating_sub(voice.cursor);
            if remaining == 0 {
                if let Some(done) = slot.take() {
                    finished[finished_len] = Some(done.pcm);
                    finished_len += 1;
                }
                continue;
            }
            active = true;
            let count = remaining.min(out.len());
            let src = &voice.pcm[voice.cursor..voice.cursor + count];
            for (dst, &sample) in out[..count].iter_mut().zip(src) {
                *dst += sample;
            }
            voice.cursor += count;
            if voice.cursor >= voice.pcm.len() {
                if let Some(done) = slot.take() {
                    finished[finished_len] = Some(done.pcm);
                    finished_len += 1;
                }
            }
        }
        for item in finished.iter_mut().take(finished_len) {
            if let Some(pcm) = item.take() {
                self.retire_pcm(pcm);
            }
        }
        if active {
            for sample in out.iter_mut() {
                let abs = sample.abs();
                if abs > 0.85 {
                    let excess = (abs - 0.85) / 0.15;
                    *sample = sample.signum() * (0.85 + 0.13 * excess.tanh());
                }
            }
        }
        active
    }
}

extern "C" fn render_callback(
    in_ref_con: *mut c_void,
    io_action_flags: *mut u32,
    _in_time_stamp: *const c_void,
    _in_bus_number: u32,
    in_number_frames: u32,
    io_data: *mut AudioBufferList,
) -> OsStatus {
    LAST_CALLBACK_MS.store(monotonic_ms(), Ordering::Relaxed);
    if io_data.is_null() || in_ref_con.is_null() {
        return 0;
    }
    let list = unsafe { &mut *io_data };
    if list.number_buffers == 0 {
        return 0;
    }
    let buf = &mut list.buffers[0];
    if buf.data.is_null() || buf.data_byte_size == 0 {
        return 0;
    }
    let max_samples = buf.data_byte_size as usize / std::mem::size_of::<f32>();
    let sample_count = (in_number_frames as usize * CHANNELS as usize).min(max_samples);
    let samples = unsafe { std::slice::from_raw_parts_mut(buf.data.cast::<f32>(), sample_count) };

    let state = unsafe { &*(in_ref_con as *const Mutex<MixerState>) };
    let mut locked = None;
    for _ in 0..64 {
        if let Ok(guard) = state.try_lock() {
            locked = Some(guard);
            break;
        }
        std::hint::spin_loop();
    }
    let Some(mut mixer) = locked else {
        samples.fill(0.0);
        if !io_action_flags.is_null() {
            unsafe { *io_action_flags |= K_AUDIO_UNIT_RENDER_ACTION_OUTPUT_IS_SILENCE };
        }
        return 0;
    };
    if !mixer.running {
        samples.fill(0.0);
        if !io_action_flags.is_null() {
            unsafe { *io_action_flags |= K_AUDIO_UNIT_RENDER_ACTION_OUTPUT_IS_SILENCE };
        }
        return 0;
    }
    let active = mixer.mix_into(samples);
    if active {
        mixer.silent_frames = 0;
        if !io_action_flags.is_null() {
            unsafe { *io_action_flags &= !K_AUDIO_UNIT_RENDER_ACTION_OUTPUT_IS_SILENCE };
        }
    } else {
        mixer.silent_frames = mixer.silent_frames.saturating_add(u64::from(in_number_frames));
        if !io_action_flags.is_null() {
            unsafe { *io_action_flags |= K_AUDIO_UNIT_RENDER_ACTION_OUTPUT_IS_SILENCE };
        }
    }
    0
}

struct OutputUnit {
    unit: AudioComponentInstance,
    mixer_ptr: *mut Mutex<MixerState>,
}

impl OutputUnit {
    fn new() -> Result<Self, String> {
        let desc = AudioComponentDescription {
            component_type: K_AUDIO_UNIT_TYPE_OUTPUT,
            component_sub_type: K_AUDIO_UNIT_SUBTYPE_DEFAULT_OUTPUT,
            component_manufacturer: K_AUDIO_UNIT_MANUFACTURER_APPLE,
            component_flags: 0,
            component_flags_mask: 0,
        };
        let comp = unsafe { AudioComponentFindNext(ptr::null_mut(), &desc) };
        if comp.is_null() {
            return Err("DefaultOutput AudioComponent not found".to_owned());
        }
        let mut unit: AudioComponentInstance = ptr::null_mut();
        let status = unsafe { AudioComponentInstanceNew(comp, &mut unit) };
        if status != 0 || unit.is_null() {
            return Err(format!("AudioComponentInstanceNew failed ({status})"));
        }

        let fmt = pcm_format();
        let status = unsafe {
            AudioUnitSetProperty(
                unit,
                K_AUDIO_UNIT_PROPERTY_STREAM_FORMAT,
                K_AUDIO_UNIT_SCOPE_INPUT,
                0,
                (&fmt as *const AudioStreamBasicDescription).cast::<c_void>(),
                std::mem::size_of::<AudioStreamBasicDescription>() as u32,
            )
        };
        if status != 0 {
            unsafe { AudioComponentInstanceDispose(unit) };
            return Err(format!("AudioUnitSetProperty(StreamFormat) failed ({status})"));
        }

        let mixer_ptr = Box::into_raw(Box::new(Mutex::new(MixerState::empty())));
        let cb = AURenderCallbackStruct {
            input_proc: render_callback,
            input_proc_ref_con: mixer_ptr.cast::<c_void>(),
        };
        let status = unsafe {
            AudioUnitSetProperty(
                unit,
                K_AUDIO_UNIT_PROPERTY_SET_RENDER_CALLBACK,
                K_AUDIO_UNIT_SCOPE_INPUT,
                0,
                (&cb as *const AURenderCallbackStruct).cast::<c_void>(),
                std::mem::size_of::<AURenderCallbackStruct>() as u32,
            )
        };
        if status != 0 {
            unsafe {
                AudioComponentInstanceDispose(unit);
                drop(Box::from_raw(mixer_ptr));
            }
            return Err(format!(
                "AudioUnitSetProperty(SetRenderCallback) failed ({status})"
            ));
        }

        let status = unsafe { AudioUnitInitialize(unit) };
        if status != 0 {
            unsafe {
                AudioComponentInstanceDispose(unit);
                drop(Box::from_raw(mixer_ptr));
            }
            return Err(format!("AudioUnitInitialize failed ({status})"));
        }

        Ok(Self { unit, mixer_ptr })
    }

    fn mixer(&self) -> &Mutex<MixerState> {
        unsafe { &*self.mixer_ptr }
    }

    fn trigger(&mut self, pcm: Arc<Vec<f32>>) -> Result<(), String> {
        let (_retired, _stolen, was_running) = {
            let mut mixer = self
                .mixer()
                .lock()
                .map_err(|_| "mixer mutex poisoned".to_owned())?;
            let retired = mixer.take_retired();
            let was_running = mixer.running;
            let stolen = mixer.push_voice(pcm);
            mixer.running = true;
            (retired, stolen, was_running)
        };

        if !was_running {
            LAST_CALLBACK_MS.store(monotonic_ms(), Ordering::Relaxed);
            let status = unsafe { AudioOutputUnitStart(self.unit) };
            if status != 0 {
                if let Ok(mut mixer) = self.mixer().lock() {
                    mixer.running = false;
                }
                return Err(format!("AudioOutputUnitStart failed ({status})"));
            }
        } else {
            let last_cb = LAST_CALLBACK_MS.load(Ordering::Relaxed);
            if last_cb != 0 && monotonic_ms().saturating_sub(last_cb) > CALLBACK_STALL_MS {
                return Err("audio unit callback stalled".to_owned());
            }
        }
        Ok(())
    }

    fn is_running(&self) -> bool {
        self.mixer().lock().is_ok_and(|mixer| mixer.running)
    }

    fn stop_if_idle(&mut self) -> bool {
        let (_retired, should_stop, stalled) = self.mixer().lock().map_or(
            (std::array::from_fn(|_| None), false, false),
            |mut mixer| {
                let retired = mixer.take_retired();
                if !mixer.running {
                    return (retired, false, false);
                }
                let idle_done = mixer.silent_frames >= IDLE_SILENT_FRAMES
                    && mixer.voices.iter().all(Option::is_none);
                if idle_done {
                    mixer.running = false;
                    (retired, true, false)
                } else {
                    let last_cb = LAST_CALLBACK_MS.load(Ordering::Relaxed);
                    let stalled = last_cb != 0
                        && monotonic_ms().saturating_sub(last_cb) > CALLBACK_STALL_MS;
                    if stalled {
                        mixer.running = false;
                    }
                    (retired, false, stalled)
                }
            },
        );
        if should_stop {
            unsafe { AudioOutputUnitStop(self.unit) };
        }
        stalled
    }
}

impl Drop for OutputUnit {
    fn drop(&mut self) {
        if let Ok(mut mixer) = self.mixer().lock() {
            mixer.running = false;
        }
        unsafe {
            AudioOutputUnitStop(self.unit);
            AudioUnitUninitialize(self.unit);
            AudioComponentInstanceDispose(self.unit);
            drop(Box::from_raw(self.mixer_ptr));
        }
    }
}

struct CachedSound {
    path: PathBuf,
    modified: Option<SystemTime>,
    checked_at: Instant,
    pcm: Arc<Vec<f32>>,
}

struct AudioEngine {
    sounds_dir: PathBuf,
    output: Option<OutputUnit>,
    cache: HashMap<String, CachedSound>,
}

impl AudioEngine {
    fn new(sounds_dir: PathBuf) -> Self {
        let mut engine = Self {
            sounds_dir,
            output: None,
            cache: HashMap::new(),
        };
        engine.warmup();
        engine
    }

    fn resolve_file(&self, slug: &str) -> Option<(PathBuf, u32, f32)> {
        let custom = self.sounds_dir.join(format!("{slug}.mp3"));
        if custom.is_file() {
            return Some((custom, K_AUDIO_FILE_MP3_TYPE, 1.0));
        }
        let builtin = PathBuf::from(format!("/System/Library/Sounds/{slug}.aiff"));
        if builtin.is_file() {
            return Some((builtin, K_AUDIO_FILE_AIFF_TYPE, 1.8));
        }
        None
    }

    fn load_pcm(&mut self, slug: &str) -> Option<Arc<Vec<f32>>> {
        let now = Instant::now();
        if let Some(entry) = self.cache.get_mut(slug) {
            if now.duration_since(entry.checked_at) < STAT_TTL {
                return Some(Arc::clone(&entry.pcm));
            }
            let modified = fs::metadata(&entry.path).and_then(|m| m.modified()).ok();
            if entry.modified == modified && entry.path.is_file() {
                entry.checked_at = now;
                return Some(Arc::clone(&entry.pcm));
            }
        }
        let (path, hint, gain) = self.resolve_file(slug)?;
        let modified = fs::metadata(&path).and_then(|m| m.modified()).ok();
        let bytes = fs::read(&path).ok()?;
        let decoded = decode_audio_bytes(&bytes, hint, gain).ok()?;
        let pcm = Arc::new(decoded);
        self.cache.insert(
            slug.to_owned(),
            CachedSound {
                path,
                modified,
                checked_at: now,
                pcm: Arc::clone(&pcm),
            },
        );
        Some(pcm)
    }

    fn warmup(&mut self) {
        if let Ok(entries) = fs::read_dir(&self.sounds_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) == Some("mp3") {
                    if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                        if valid_slug(stem) {
                            let _ = self.load_pcm(stem);
                        }
                    }
                }
            }
        }
        if self.output.is_none() {
            self.output = OutputUnit::new().ok();
        }
    }

    fn play(&mut self, slug: &str) {
        if !self.is_running() && OUTPUT_DEVICE_CHANGED.swap(false, Ordering::AcqRel) {
            self.output = None;
        }
        let Some(pcm) = self.load_pcm(slug) else {
            return;
        };
        if self.output.is_none() {
            let Ok(unit) = OutputUnit::new() else {
                return;
            };
            self.output = Some(unit);
        }
        if let Some(output) = self.output.as_mut() {
            if output.trigger(Arc::clone(&pcm)).is_err() {
                self.output = None;
                if let Ok(mut unit) = OutputUnit::new() {
                    if unit.trigger(pcm).is_ok() {
                        self.output = Some(unit);
                    }
                }
            }
        }
    }

    fn is_running(&self) -> bool {
        self.output.as_ref().is_some_and(OutputUnit::is_running)
    }

    fn poll_idle(&mut self) {
        if let Some(output) = self.output.as_mut() {
            if output.stop_if_idle() {
                self.output = None;
            }
        }
        if !self.is_running() && OUTPUT_DEVICE_CHANGED.swap(false, Ordering::AcqRel) {
            self.output = None;
        }
    }
}

fn valid_slug(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 48
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn sound_exists(sounds_dir: &Path, slug: &str) -> bool {
    sounds_dir.join(format!("{slug}.mp3")).is_file()
        || Path::new(&format!("/System/Library/Sounds/{slug}.aiff")).is_file()
}

fn handle_client<S: Read + Write>(mut stream: S, sounds_dir: &Path, tx: &SyncSender<String>) {
    let mut reader = BufReader::new(&mut stream);
    let mut line = String::new();
    let Ok(n) = reader.by_ref().take(65).read_line(&mut line) else {
        return;
    };
    if n == 0 {
        return;
    }
    let slug = line.trim_end_matches(['\r', '\n']);
    if valid_slug(slug) && sound_exists(sounds_dir, slug) {
        let _ = tx.try_send(slug.to_owned());
        let _ = stream.write_all(b"ok\n");
        let _ = stream.flush();
    }
}

fn main() {
    register_default_output_listener();
    let home = env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp"));
    let sounds_dir = home.join(".local/share/agent-sounds");
    let sock_dir = home.join(".cache/agent-sounds");
    let _ = fs::create_dir_all(&sock_dir);
    let _ = fs::set_permissions(&sock_dir, fs::Permissions::from_mode(0o700));
    let sock_path = sock_dir.join("sock");
    let _ = fs::remove_file(&sock_path);

    let (tx, rx) = mpsc::sync_channel::<String>(32);
    let audio_dir = sounds_dir.clone();
    thread::Builder::new()
        .name("audio-engine".into())
        .spawn(move || {
            let mut engine = AudioEngine::new(audio_dir);
            loop {
                let slug = if engine.is_running() {
                    match rx.recv_timeout(WORKER_IDLE_POLL) {
                        Ok(s) => s,
                        Err(RecvTimeoutError::Timeout) => {
                            engine.poll_idle();
                            continue;
                        }
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                } else {
                    match rx.recv() {
                        Ok(s) => s,
                        Err(_) => break,
                    }
                };
                engine.play(&slug);
            }
        })
        .expect("spawn audio engine");

    let uds_tx = tx.clone();
    let uds_dir = sounds_dir.clone();
    let uds_sock = sock_path.clone();
    thread::Builder::new()
        .name("uds-listener".into())
        .spawn(move || {
            let Ok(listener) = UnixListener::bind(&uds_sock) else {
                return;
            };
            let _ = fs::set_permissions(&uds_sock, fs::Permissions::from_mode(0o600));
            for stream in listener.incoming().flatten() {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
                handle_client(stream, &uds_dir, &uds_tx);
            }
        })
        .expect("spawn uds listener");

    let tcp = TcpListener::bind(LISTEN_ADDR).expect("bind 127.0.0.1:47123");
    for stream in tcp.incoming().flatten() {
        let _ = stream.set_nodelay(true);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        handle_client(stream, &sounds_dir, &tx);
    }
}
