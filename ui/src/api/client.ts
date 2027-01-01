import { create, toBinary } from "@bufbuild/protobuf";
import { err, ok, type Result } from "ws-error-typescript";
import { type CatalogApiError, makeVersionUnknownError } from "@/api/errorMap";
import {
  fromProtoEquipmentProfile,
  fromProtoMasterExercise,
  fromProtoMesocycle,
  fromProtoMuscleBalance,
  fromProtoMuscleGroup,
  fromProtoPinnedNote,
  fromProtoProgram,
  fromProtoProgramVersion,
  fromProtoUserExerciseOverlay,
  toBigInt,
  toProtoEquipmentProfile,
  toProtoMasterExercise,
  toProtoMesocyclePhase,
  toProtoPinnedNote,
  toProtoProgram,
  toProtoUserExerciseOverlay,
} from "@/api/protoMapping";
import { createProtoRequester, type FetchFn, type ProtoRequesterOptions } from "@/api/protoRequest";
import type {
  EquipmentSetupProfile,
  ExerciseCatalogPayload,
  ListExercisesParams,
  ListProgramsParams,
  MasterExercise,
  MesocycleAdvance,
  MesocyclePhase,
  MuscleGroup,
  MuscleGroupBalanceState,
  PinnedNote,
  Program,
  ProgramWithBalance,
  UserExerciseOverlay,
} from "@/api/types";
import {
  AdvanceMesocyclePhaseRequestSchema,
  AdvanceMesocyclePhaseResponseSchema,
  AppendMasterExerciseRequestSchema,
  AppendMasterExerciseResponseSchema,
  CreateOrUpdateProgramRequestSchema,
  CreateOrUpdateProgramResponseSchema,
  DeleteProgramRequestSchema,
  DeleteProgramResponseSchema,
  DismissPinnedNoteRequestSchema,
  DismissPinnedNoteResponseSchema,
  GetProgramResponseSchema,
  ListExercisesResponseSchema,
  ListMuscleGroupsResponseSchema,
  ListProgramsResponseSchema,
  PreviewProgramBalanceRequestSchema,
  PreviewProgramBalanceResponseSchema,
  SaveEquipmentSetupProfileRequestSchema,
  SaveEquipmentSetupProfileResponseSchema,
  UpsertPinnedNoteRequestSchema,
  UpsertPinnedNoteResponseSchema,
  UpsertUserExerciseOverlayRequestSchema,
  UpsertUserExerciseOverlayResponseSchema,
} from "@/generated/proto/catalog_api_pb";

const CLIENT_SOURCE = "api.catalogClient";

/**
 * Result of a newest-wins write. keptNewer: the server held a newer row, so
 * value is that stored row and not what was sent.
 */
export type NewestWinsResult<T> = Result<T, CatalogApiError> & {
  readonly keptNewer?: boolean | undefined;
};

export type { FetchFn };

export type CatalogApiClientOptions = ProtoRequesterOptions;

export interface CatalogApiClient {
  listMuscleGroups(): Promise<Result<readonly MuscleGroup[], CatalogApiError>>;
  listExercises(
    params?: ListExercisesParams,
  ): Promise<Result<ExerciseCatalogPayload, CatalogApiError>>;
  appendMasterExercise(exercise: MasterExercise): Promise<Result<MasterExercise, CatalogApiError>>;
  upsertUserExerciseOverlay(
    overlay: UserExerciseOverlay,
  ): Promise<NewestWinsResult<UserExerciseOverlay>>;
  saveEquipmentSetupProfile(
    profile: EquipmentSetupProfile,
  ): Promise<NewestWinsResult<EquipmentSetupProfile>>;
  upsertPinnedNote(note: PinnedNote): Promise<NewestWinsResult<PinnedNote>>;
  dismissPinnedNote(noteId: string): Promise<Result<PinnedNote, CatalogApiError>>;
  listPrograms(params?: ListProgramsParams): Promise<Result<readonly Program[], CatalogApiError>>;
  getProgram(programId: string): Promise<Result<ProgramWithBalance, CatalogApiError>>;
  createOrUpdateProgram(program: Program): Promise<Result<ProgramWithBalance, CatalogApiError>>;
  advanceMesocyclePhase(
    programId: string,
    mesocycleId: string,
    nextPhase: MesocyclePhase,
  ): Promise<Result<MesocycleAdvance, CatalogApiError>>;
  /** Permanent. `version` is the one the user saw; the server refuses any other. */
  deleteProgram(programId: string, version: number): Promise<Result<string, CatalogApiError>>;
  previewProgramBalance(
    program: Program,
  ): Promise<Result<readonly MuscleGroupBalanceState[], CatalogApiError>>;
}

// =============================================================================
// Client Factory
// =============================================================================

export function createCatalogApiClient(options: CatalogApiClientOptions = {}): CatalogApiClient {
  const { requestProto, missingFieldError } = createProtoRequester(CLIENT_SOURCE, options);

  return {
    async listMuscleGroups() {
      const res = await requestProto({
        method: "GET",
        path: "/v1/registry/muscle-groups",
        responseSchema: ListMuscleGroupsResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      return ok(res.value.muscleGroups.map(fromProtoMuscleGroup));
    },

    async listExercises(params) {
      const query = new URLSearchParams();
      if (params?.muscleGroupId !== undefined && params.muscleGroupId.length > 0) {
        query.set("muscle_group_id", params.muscleGroupId);
      }
      if (params?.includeArchived !== undefined) {
        query.set("include_archived", params.includeArchived ? "true" : "false");
      }
      if (params?.searchQuery !== undefined && params.searchQuery.length > 0) {
        query.set("search_query", params.searchQuery);
      }
      const queryString = query.toString();
      const path =
        queryString.length > 0 ? `/v1/registry/exercises?${queryString}` : "/v1/registry/exercises";

      const res = await requestProto({
        method: "GET",
        path,
        responseSchema: ListExercisesResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      return ok({
        masterExercises: res.value.masterExercises.map(fromProtoMasterExercise),
        overlays: res.value.overlays.map(fromProtoUserExerciseOverlay),
        equipmentProfiles: res.value.equipmentProfiles.map(fromProtoEquipmentProfile),
        pinnedNotes: res.value.pinnedNotes.map(fromProtoPinnedNote),
      });
    },

    async appendMasterExercise(exercise) {
      const res = await requestProto({
        method: "POST",
        path: "/v1/registry/exercises/master",
        encodeBody: () =>
          toBinary(
            AppendMasterExerciseRequestSchema,
            create(AppendMasterExerciseRequestSchema, {
              exercise: toProtoMasterExercise(exercise),
            }),
          ),
        responseSchema: AppendMasterExerciseResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.exercise === undefined) {
        return err(missingFieldError("POST /v1/registry/exercises/master", "exercise"));
      }
      return ok(fromProtoMasterExercise(res.value.exercise));
    },

    async upsertUserExerciseOverlay(overlay) {
      const res = await requestProto({
        method: "PUT",
        path: "/v1/registry/exercises/overlay",
        encodeBody: () =>
          toBinary(
            UpsertUserExerciseOverlayRequestSchema,
            create(UpsertUserExerciseOverlayRequestSchema, {
              overlay: toProtoUserExerciseOverlay(overlay),
            }),
          ),
        responseSchema: UpsertUserExerciseOverlayResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.overlay === undefined) {
        return err(missingFieldError("PUT /v1/registry/exercises/overlay", "overlay"));
      }
      return {
        ...ok(fromProtoUserExerciseOverlay(res.value.overlay)),
        keptNewer: res.value.keptNewer,
      };
    },

    async saveEquipmentSetupProfile(profile) {
      const res = await requestProto({
        method: "POST",
        path: "/v1/profiles/equipment",
        encodeBody: () =>
          toBinary(
            SaveEquipmentSetupProfileRequestSchema,
            create(SaveEquipmentSetupProfileRequestSchema, {
              profile: toProtoEquipmentProfile(profile),
            }),
          ),
        responseSchema: SaveEquipmentSetupProfileResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.profile === undefined) {
        return err(missingFieldError("POST /v1/profiles/equipment", "profile"));
      }
      return {
        ...ok(fromProtoEquipmentProfile(res.value.profile)),
        keptNewer: res.value.keptNewer,
      };
    },

    async upsertPinnedNote(note) {
      const res = await requestProto({
        method: "PUT",
        path: "/v1/notes/pinned",
        encodeBody: () =>
          toBinary(
            UpsertPinnedNoteRequestSchema,
            create(UpsertPinnedNoteRequestSchema, {
              note: toProtoPinnedNote(note),
            }),
          ),
        responseSchema: UpsertPinnedNoteResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.note === undefined) {
        return err(missingFieldError("PUT /v1/notes/pinned", "note"));
      }
      return { ...ok(fromProtoPinnedNote(res.value.note)), keptNewer: res.value.keptNewer };
    },

    async dismissPinnedNote(noteId) {
      const encodedId = encodeURIComponent(noteId);
      const res = await requestProto({
        method: "POST",
        path: `/v1/notes/pinned/${encodedId}/dismiss`,
        encodeBody: () =>
          toBinary(
            DismissPinnedNoteRequestSchema,
            create(DismissPinnedNoteRequestSchema, {
              userId: "",
              noteId,
            }),
          ),
        responseSchema: DismissPinnedNoteResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.note === undefined) {
        return err(missingFieldError(`POST /v1/notes/pinned/${encodedId}/dismiss`, "note"));
      }
      return ok(fromProtoPinnedNote(res.value.note));
    },

    async listPrograms(params) {
      const query = new URLSearchParams();
      if (params?.includeArchived !== undefined) {
        query.set("include_archived", params.includeArchived ? "true" : "false");
      }
      const queryString = query.toString();
      const path = queryString.length > 0 ? `/v1/programs?${queryString}` : "/v1/programs";

      const res = await requestProto({
        method: "GET",
        path,
        responseSchema: ListProgramsResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      return ok(res.value.programs.map(fromProtoProgram));
    },

    async getProgram(programId) {
      const encodedId = encodeURIComponent(programId);
      const res = await requestProto({
        method: "GET",
        path: `/v1/programs/${encodedId}`,
        responseSchema: GetProgramResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.program === undefined) {
        return err(missingFieldError(`GET /v1/programs/${encodedId}`, "program"));
      }
      return ok({
        program: fromProtoProgram(res.value.program),
        plannedBalance: res.value.plannedBalance.map(fromProtoMuscleBalance),
        mesocycles: res.value.mesocycles.map(fromProtoMesocycle),
      });
    },

    async createOrUpdateProgram(program) {
      // Sending 0 for an unknown version would ask the server to create it.
      if (program.version === undefined) {
        return err(makeVersionUnknownError());
      }
      const res = await requestProto({
        method: "POST",
        path: "/v1/programs",
        encodeBody: () =>
          toBinary(
            CreateOrUpdateProgramRequestSchema,
            create(CreateOrUpdateProgramRequestSchema, {
              program: toProtoProgram(program),
            }),
          ),
        responseSchema: CreateOrUpdateProgramResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.program === undefined) {
        return err(missingFieldError("POST /v1/programs", "program"));
      }
      return ok({
        program: fromProtoProgram(res.value.program),
        plannedBalance: res.value.plannedBalance.map(fromProtoMuscleBalance),
        mesocycles: res.value.mesocycles.map(fromProtoMesocycle),
      });
    },

    async deleteProgram(programId, version) {
      const res = await requestProto({
        method: "POST",
        path: `/v1/programs/${encodeURIComponent(programId)}/delete`,
        encodeBody: () =>
          toBinary(
            DeleteProgramRequestSchema,
            create(DeleteProgramRequestSchema, {
              userId: "",
              programId,
              version: toBigInt(version),
            }),
          ),
        responseSchema: DeleteProgramResponseSchema,
      });
      return res.ok ? ok(programId) : res;
    },

    async advanceMesocyclePhase(programId, mesocycleId, nextPhase) {
      const encodedProgramId = encodeURIComponent(programId);
      const encodedMesoId = encodeURIComponent(mesocycleId);
      const path = `/v1/programs/${encodedProgramId}/mesocycles/${encodedMesoId}/advance`;
      const res = await requestProto({
        method: "POST",
        path,
        encodeBody: () =>
          toBinary(
            AdvanceMesocyclePhaseRequestSchema,
            create(AdvanceMesocyclePhaseRequestSchema, {
              userId: "",
              programId,
              mesocycleId,
              nextPhase: toProtoMesocyclePhase(nextPhase),
            }),
          ),
        responseSchema: AdvanceMesocyclePhaseResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.mesocycle === undefined) {
        return err(missingFieldError(`POST ${path}`, "mesocycle"));
      }
      return ok({
        mesocycle: fromProtoMesocycle(res.value.mesocycle),
        programVersion: fromProtoProgramVersion(res.value.programVersion),
      });
    },

    async previewProgramBalance(program) {
      const res = await requestProto({
        method: "POST",
        path: "/v1/programs/preview-balance",
        encodeBody: () =>
          toBinary(
            PreviewProgramBalanceRequestSchema,
            create(PreviewProgramBalanceRequestSchema, {
              program: toProtoProgram(program),
            }),
          ),
        responseSchema: PreviewProgramBalanceResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      return ok(res.value.plannedBalance.map(fromProtoMuscleBalance));
    },
  };
}
