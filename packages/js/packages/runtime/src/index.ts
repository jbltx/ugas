export { loadGame, longDurationPolicy, longEntry, longMagnitude, longPeriod, type Entity, type Game, type Issue, type SourceFile } from './game.ts';
export { longForm } from './long-form.ts';
export { validateEntity } from './validate.ts';
export { checkYamlPortability, portabilityProblem } from './yaml-portability.ts';
export { createWorld, DEFAULT_MOVE_SPEED, regionTagsEffect, STARTUP_TAGS_EFFECT, type RegionEvent, type World, type WorldLoadOptions, type WorldOptions } from './world.ts';
export { containsPoint, rotateInverse, type RegionShape } from './region-geometry.ts';
export type { ViewerPort } from './port.ts';
export type { ActiveCueSnapshot, CueSnapshot, InstanceSnapshot, Quat, RegionSnapshot, Snapshot, SpawnPointSnapshot, Vec3 } from './snapshot.ts';
export { AnchorStore, type AnchorPose } from './anchors.ts';
export { moveKeys, RawInput, type MoveKeys } from './input.ts';
export { parseScript, runScript, type PlaytestHost, type PlaytestScript, type PlaytestStep } from './playtest.ts';
export { createHeadlessHost } from './headless-host.ts';
export { makeTickCounter, type TickCounter } from './ticks.ts';
export {
  applyBounds, Attributes, pipeline,
  type AttributeDefinition, type Bound, type Operation, type ResolvedModifier,
} from './gc/attributes.ts';
export { TagContainer, tagAndParents } from './gc/tags.ts';
export { isEffectDefinition, normalizeEffect, type AreaDefinition, type DurationPolicy, type EffectAbilityGrant, type EffectDefinition, type ExecutionPolicy } from './gc/effects.ts';
export {
  GameplayController, OWNED_TAGS_EFFECT, sameInstant, TIME_RESOLUTION,
  type ApplyResult, type ControllerOptions, type ActiveCue, type CueEvent, type CueType, type EffectEvent, type EffectEventKind, type EffectHandle, type Outcome,
} from './gc/controller.ts';
export {
  evaluateAttributeBased,
  type AttributeBasedMagnitude, type CurveMagnitude, type EffectModifier, type Magnitude,
} from './gc/effects.ts';
export { CurveTable, curveValue, type CurvePoint, type RefusedCurve } from './gc/curves.ts';
export type { PipelineModifier } from './gc/attributes.ts';
export { controllerFromConfig, type ControllerFromConfigOptions } from './gc/from-config.ts';
export { advanceAllUntil, flushAll } from './gc/clock.ts';
export type { ApplyOptions, AreaTarget, RefusedExpirationEffect } from './gc/controller.ts';
export type { BoundModifier } from './gc/attributes.ts';
export {
  activationOwnedTagsEffect, normalizeAbility,
  type AbilityDefinition, type AbilityHandle, type ActivationCheck, type ActivationResult, type Affiliation,
  type AsyncActivationRequest, type AsyncValidationOptions, type AttemptEvent, type AttemptOutcome, type AttemptPhase,
  type AttemptStatus, type RejectionReason,
  type AttemptId, type GrantedAbility, type GrantHolder, type GrantOptions, type RefusedGrant, type TargetFilter, type TaskDefinition, isAbilityDefinition,
} from './gc/abilities.ts';
export { ControllerGroup, defaultTeamModel } from './gc/controller.ts';
export type { Relation, Speculation, TeamModel } from './gc/controller.ts';
export { AUTHORITATIVE_ONLY_TAG } from './gc/effects.ts';
export type {
  AsyncRequestState, AttemptState, ControllerCheckpoint, EffectInstanceState, GrantState, ModifierState, RestoreOptions, WaitState,
} from './gc/checkpoint.ts';
export { distance, forwardOf, nearest, overlapCone, overlapSphere, passesFilter, withinRange } from './gc/spatial.ts';
export type { SpatialFilter } from './gc/spatial.ts';
export type { AbilitySnapshot, PlayerSnapshot, RefusedAbilitySnapshot } from './snapshot.ts';
export {
  InputRouter, vectorModifierStep,
  type ActionDefinition, type ActionEdge, type ActionSetDefinition, type BindingInfo, type BindingOverride, type BindingRef,
  type CompositeSlot, type DeviceInput, type RefusedBinding, type RemapOptions, type RemapReason, type RemapResult, type TriggerBehavior,
} from './input.ts';
export {
  gradeScenario, gradeWith, runtimeInfo,
  type GradeCheck, type GradeError, type GradeErrorCode, type GradeOptions, type GradeResult, type GradeSource, type RefusedGrantRecord, type RuntimeInfo,
} from './grade.ts';
export {
  DEFAULT_INT_BUDGET, DeterministicRng, RNG_PROFILE, RngError,
  type RngErrorCode, type RngState,
} from './gc/rng.ts';
export type { AttributeCapture, CaptureTime, CapturedAttributes, ExecutionCalculation, ExecutionContext, ExecutionRng, ModifierResult } from './gc/executions.ts';
export { errorCode, InvalidSavedStateError, isDataErrorCode, SceneRefusedError, UgasError, type DataErrorCode, type PredictionErrorCode, type RuntimeErrorCode, type SaveRefusalReason } from './errors.ts';
export {
  PredictionClient, predictedAttemptId,
  type ActivationRequest, type PredictionEvent, type PredictionOptions, type PredictionUpdate, type RequestNode, type SubmitDropped, type SubmitRefusal, type UpdateResult,
} from './gc/prediction.ts';
export type { ControllerState, RunTrace, TraceEvent, TraceState } from './scenario/driver.ts';
export {
  attributeSetsOf, captureController, checkSnapshot, restoreController, SAVE_VERSION,
  type ActiveEffectRecord, type AttributeSetLayout, type CaptureOptions, type GCSnapshot, type RestoreOptions as SnapshotRestoreOptions,
  type RegionMembership, type SerializedAbilityGrant, type SerializedAttribute, type SerializedAttributeSet,
} from './persistence.ts';
export { WORLD_SAVE_EXTENSION, type SavedInstance, type WorldSave } from './world-save.ts';
export { advanceSnapshot, advanceWorldSave, type AdvancedSnapshot, type AdvancedWorldSave, type AdvanceOptions, type AdvanceSnapshotOptions, type MissedExecutions, type MissedExpiration } from './offline.ts';
