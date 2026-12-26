---
name: database-architecture-selection
description: Codebase-grounded database and storage architecture selection (PostgreSQL-first multi-model vs specialized engines).
disable-model-invocation: true
---

# Task: Codebase-Grounded Database Architecture Selection

Analyze this entire codebase to recommend the optimal database architecture for our application. Assume **PostgreSQL** is our default primary candidate unless concrete evidence in the codebase justifies adding or switching to a specialized engine. Also look at `~/code/superstarter/` for optimal PostgreSQL practices, references, and/or insights and paradigms.

## 1. Architectural Decision Framework
Evaluate our application's data requirements against **Stonebraker’s 2×2 DBMS Matrix** (Data Complexity × Query Capability) and modern multi-model patterns:

| Quadrant / Paradigm | Characteristics | Primary Engine & PostgreSQL Capabilities |
| :--- | :--- | :--- |
| **Relational (RDBMS)** *(Simple Data + Rich Querying)* | Structured entities, strict schemas, ACID transactions, foreign keys, complex joins. | **PostgreSQL (Core):** Standard normalized tables, indexes, CTEs, transactions. |
| **Object-Relational (ORDBMS)** *(Complex Data + Rich Querying)* | Semi-structured documents, geospatial data, AI embeddings, key-value attributes. | **PostgreSQL Extensions (Multi-Model):** Document: `JSONB` + GIN indexes (replaces MongoDB); AI / Vector: `pgvector` (replaces Pinecone/Qdrant); Spatial / GIS: `PostGIS`; Key-Value: `HSTORE` / `JSONB`. |
| **File / Object Storage** *(Simple/Blob Data + No Query)* | Raw media, large binary files, static assets, cold logs. | **Object Storage (S3/R2)** or **SQLite** (if strictly single-node, local/embedded, low-concurrency). |
| **Specialized NoSQL Escape Hatches** *(Only if Postgres hits hard limits)* | Workloads where row-oriented ORDBMS breaks down at scale. | In-Memory Cache / PubSub: Redis/Valkey (sub-ms ephemeral state, rate limiting); Wide-Column / Time-Series: Cassandra / ClickHouse / TimescaleDB (massive append-only ingestion/OLAP); Deep Graph: Neo4j / Apache AGE (unbounded multi-hop graph traversals). |

## 2. Codebase Audit Instructions
Inspect the repository before answering. Specifically check:
1. **Data Models & Schemas:** Scan ORM models, migrations, TypeScript interfaces, Pydantic/Zod schemas, or protobufs to classify data shapes (relational, nested JSON, vectors, geospatial, time-series).
2. **Access & Query Patterns:** Inspect API routes, controllers, services, and repositories to determine read/write ratios, join complexity, full-text search needs, and transaction/consistency requirements.
3. **Infrastructure & Dependencies:** Check `package.json`, `requirements.txt`, `go.mod`, `Cargo.toml`, `docker-compose.yml`, and `.env` examples for existing drivers, ORMs, caching layers, or background job queues.
4. **Scale & Operational Complexity:** Identify concurrency bottlenecks, real-time requirements, or multi-tenant isolation patterns.

## 3. Required Output Format
Provide a decisive, evidence-backed recommendation structured as follows:
1. **Final Verdict:** State clearly whether **PostgreSQL alone**, **PostgreSQL + a specific companion (e.g., Redis/S3)**, or an **alternative database** is optimal—and why.
2. **Codebase Evidence Mapping:** Cite specific files, models, and query patterns from our repo that map to the framework above.
3. **Recommended Postgres Configuration (if applicable):** List exact extensions (`pgvector`, `PostGIS`, `pg_trgm`, etc.), indexing strategies (`B-Tree`, `GIN`, `HNSW`), and where to use strict relational tables vs. `JSONB`.
4. **Trade-Offs & Future Bottlenecks:** Identify the exact feature or scale threshold in our codebase that would eventually require splitting out a dedicated NoSQL/cache/analytics engine.

### Alternative Engines to Evaluate Against PostgreSQL
Check if the codebase exhibits any of these specific architectural signatures before defaulting to PostgreSQL:
- **SQLite / Turso:** App is local-first, desktop/mobile, CLI-based, or deployed on edge workers with minimal concurrent writes.
- **DuckDB:** Codebase processes heavy analytical queries, dataframes, CSV/Parquet files, or embedded BI reporting (consider **Postgres for OLTP + DuckDB for OLAP**).
- **ClickHouse:** Codebase ingests massive volumes of immutable time-series events, logs, or telemetry requiring sub-second aggregations.
- **MySQL:** Existing infrastructure, ORMs, or raw SQL queries explicitly rely on MySQL-specific syntax or Vitess sharding.
- **MongoDB / DynamoDB:** Data models are strictly document/key-value with zero cross-entity joins and extreme write throughput.
- **Redis / Valkey:** Codebase requires sub-millisecond ephemeral caching, distributed locks, rate-limiting, or pub/sub messaging alongside Postgres.
