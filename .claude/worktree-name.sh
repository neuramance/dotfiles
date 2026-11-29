#!/usr/bin/env bash
set -euo pipefail

words=(
  otter badger bison camel coyote dingo ferret gerbil gibbon hyena ibex jackal jaguar koala lemur
  llama lynx marmot ocelot okapi panda puma rabbit stoat tapir tiger walrus weasel wombat zebra
  alpaca bobcat donkey hippo rhino sloth skunk shrew vole hare wolf deer seal whale orca lion
  goat sheep horse mule mouse boar hound corgi poodle collie tabby kitten calf lamb fawn foal
  finch heron raven crow wren lark hawk eagle falcon osprey pigeon parrot puffin quail swan
  goose duck gull ibis egret crane magpie oriole toucan condor cuckoo kite snipe thrush linnet
  grouse petrel macaw
  trout salmon carp tuna shark squid crab shrimp prawn clam oyster mussel urchin coral kelp
  manta marlin minnow guppy tetra sprat bream tench dory wrasse conch limpet krill
  gecko iguana cobra viper mamba newt toad frog turtle beetle hornet wasp moth aphid cicada
  mantis locust weevil spider snail
  maple cedar birch aspen alder beech larch pine spruce poplar acacia bamboo banyan baobab palm
  teak ebony balsa fern moss clover lilac lotus tulip poppy orchid peony pansy dahlia crocus
  zinnia mallow sorrel thyme mint dill fennel chive cumin anise nutmeg sumac
  pear plum peach cherry grape lemon lime mango papaya guava kiwi quince banana orange citron
  pomelo lychee berry almond cashew pecan walnut peanut acorn celery onion garlic leek radish
  turnip potato tomato pepper squash chard kale endive cress lentil bean wheat barley rice
  millet quinoa sesame honey toffee nougat waffle bagel scone pasta pesto sushi tofu miso cocoa
  latte butter cheese yogurt sorbet gelato wasabi tahini hummus pita naan taco nacho
  agate beryl garnet onyx opal quartz topaz zircon basalt marble slate flint chalk pumice cobalt
  copper nickel brass pewter iron zinc steel mica talc gypsum ochre umber indigo ivory linen
  cotton velvet satin silk wool denim tweed felt suede twine raffia wicker rattan
  storm breeze squall frost snow sleet hail rain comet meteor nebula planet moon star tide wave
  surf reef lagoon atoll island canyon mesa dune oasis tundra steppe meadow valley glade grove
  forest jungle marsh summit fjord geyser cavern grotto river brook creek pond lake harbor cove
  cape strait canal
  anvil anchor arrow banjo barrel basket beacon bell bobbin bottle candle canoe kayak cello
  chisel cradle crayon drum flute gavel goblet hammer helmet kettle ladder loom needle oboe
  paddle pencil piano pillow quill rocket rudder shovel sledge stool teapot timber trowel violin
  wagon wheel zither abacus pulley lever piston spigot turret gable lintel pillar plinth dome
  spire tower bridge pier quay jetty
)

checkout=$(git rev-parse --path-format=absolute --git-common-dir)
worktrees=${checkout%/.git}/.claude/worktrees
first=$((RANDOM % ${#words[@]}))

for ((try = 0; ; try++)); do
  name=${words[(first + try) % ${#words[@]}]}
  ((try < ${#words[@]})) || name+=-${words[RANDOM % ${#words[@]}]}
  [[ -e $worktrees/$name ]] && continue
  git show-ref --verify --quiet "refs/heads/worktree-$name" && continue
  printf '%s\n' "$name"
  exit
done
