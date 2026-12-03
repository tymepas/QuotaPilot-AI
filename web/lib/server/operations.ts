// Methods that change fieldwork data (generated class FieldworkOperations). Server-side only.
//
// Each function takes the operator ID from a session the caller has already verified with
// authoriseRequest(), signs a single-use grant for exactly the arguments it is about to
// send, and makes the generated Graft call. The backend verifies the grant again and
// refuses anything else, including calls that reach the Gateway directly.

import { actionSavedSchema, savedSchema } from "../schemas";
import { GRAFT_WRITE_TIMEOUT_MS } from "./config";
import { call, operationsClient } from "./fieldwork";
import { signGrant } from "./grants";

export const registerProject = (payloadJson: string, operatorId: string) =>
  call("registerProject", savedSchema,
    () => operationsClient().registerProject(payloadJson, signGrant("registerProject", [payloadJson], operatorId)), GRAFT_WRITE_TIMEOUT_MS);

export const recordSnapshot = (payloadJson: string, operatorId: string) =>
  call("recordSnapshot", savedSchema,
    () => operationsClient().recordSnapshot(payloadJson, signGrant("recordSnapshot", [payloadJson], operatorId)), GRAFT_WRITE_TIMEOUT_MS);

export const importCsv = (kind: string, csvText: string, operatorId: string) =>
  call("importCsv", savedSchema,
    () => operationsClient().importCsv(kind, csvText, signGrant("importCsv", [kind, csvText], operatorId)), GRAFT_WRITE_TIMEOUT_MS);

export const recordSoftLaunchReview = (payloadJson: string, operatorId: string) =>
  call("recordSoftLaunchReview", savedSchema,
    () => operationsClient().recordSoftLaunchReview(payloadJson, signGrant("recordSoftLaunchReview", [payloadJson], operatorId)), GRAFT_WRITE_TIMEOUT_MS);

export const updateFieldworkStage = (payloadJson: string, operatorId: string) =>
  call("updateFieldworkStage", savedSchema,
    () => operationsClient().updateFieldworkStage(payloadJson, signGrant("updateFieldworkStage", [payloadJson], operatorId)), GRAFT_WRITE_TIMEOUT_MS);

// Phase 3: internal recovery actions. The grant is signed over the proposal AND the approval,
// so neither can be changed on the way. The backend decides, under its writer lock, whether the
// approval is still for this store generation and revision, unexpired and unused.

export const recordRecoveryAction = (proposalJson: string, approvalJson: string, operatorId: string) =>
  call("recordRecoveryAction", actionSavedSchema,
    () => operationsClient().recordRecoveryAction(proposalJson, approvalJson, signGrant("recordRecoveryAction", [proposalJson, approvalJson], operatorId)),
    GRAFT_WRITE_TIMEOUT_MS);

export const updateRecoveryActionStatus = (payloadJson: string, operatorId: string) =>
  call("updateRecoveryActionStatus", actionSavedSchema,
    () => operationsClient().updateRecoveryActionStatus(payloadJson, signGrant("updateRecoveryActionStatus", [payloadJson], operatorId)), GRAFT_WRITE_TIMEOUT_MS);
