# API Schema Projection (`liftlab` Protobuf Wire Contract)

> **Auto-generated — DO NOT HAND-EDIT.**
> Regenerate via `./scripts/gen_proto.sh` from `schemas/proto/*.proto`.

## Schema & Generated Artifact Map

| Schema File | Package | Syntax | C++ Header (`generated/cpp/`) | TypeScript Module (`ui/src/generated/proto/`) |
| :--- | :--- | :--- | :--- | :--- |
| `schemas/proto/common.proto` | `liftlab.v1` | `proto3` | `generated/cpp/common.pb.h` | `ui/src/generated/proto/common_pb.ts` |

---

## `schemas/proto/common.proto` (`liftlab.v1`)

### Enums

#### Enum `liftlab.v1.ErrorCode`

Machine-readable error codes shared across HTTP and WebSocket responses.

| Value | Number | Description |
| :--- | ---: | :--- |
| `ERROR_CODE_UNSPECIFIED` | `0` | — |
| `ERROR_CODE_INVALID_ARGUMENT` | `1` | — |
| `ERROR_CODE_NOT_FOUND` | `2` | — |
| `ERROR_CODE_ALREADY_EXISTS` | `3` | — |
| `ERROR_CODE_CONFLICT` | `4` | — |
| `ERROR_CODE_UNAUTHENTICATED` | `5` | — |
| `ERROR_CODE_PERMISSION_DENIED` | `6` | — |
| `ERROR_CODE_PRECONDITION_FAILED` | `7` | — |
| `ERROR_CODE_RATE_LIMITED` | `8` | — |
| `ERROR_CODE_INTERNAL` | `9` | — |
| `ERROR_CODE_UNAVAILABLE` | `10` | — |

#### Enum `liftlab.v1.HealthStatus`

Coarse operational health state of a service or dependency.

| Value | Number | Description |
| :--- | ---: | :--- |
| `HEALTH_STATUS_UNSPECIFIED` | `0` | — |
| `HEALTH_STATUS_OK` | `1` | — |
| `HEALTH_STATUS_DEGRADED` | `2` | — |
| `HEALTH_STATUS_UNAVAILABLE` | `3` | — |

#### Enum `liftlab.v1.WeightUnit`

Mass display and input unit. Canonical storage and computation always use kilograms.

| Value | Number | Description |
| :--- | ---: | :--- |
| `WEIGHT_UNIT_UNSPECIFIED` | `0` | — |
| `WEIGHT_UNIT_KG` | `1` | — |
| `WEIGHT_UNIT_LB` | `2` | — |

### Messages

#### Message `liftlab.v1.ErrorPayload`

Structured error envelope returned by backend endpoints.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `code` | `code` | `liftlab.v1.ErrorCode` | singular | — |
| `2` | `message` | `message` | `string` | singular | — |
| `3` | `request_id` | `requestId` | `string` | singular | — |
| `4` | `details` | `details` | `map<string, string>` | map | — |

#### Message `liftlab.v1.ServiceHealth`

Health check response payload for service liveness and readiness probes.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `status` | `status` | `liftlab.v1.HealthStatus` | singular | — |
| `2` | `service` | `service` | `string` | singular | — |
| `3` | `version` | `version` | `string` | singular | — |
| `4` | `checked_at` | `checkedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `5` | `detail` | `detail` | `string` | singular | — |

#### Message `liftlab.v1.TimestampMs`

UTC wall-clock timestamp in milliseconds since the Unix epoch.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `epoch_ms` | `epochMs` | `int64` | singular | — |

#### Message `liftlab.v1.Uuid`

Canonical lowercase UUID string wrapper (RFC 9562).

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `value` | `value` | `string` | singular | — |
