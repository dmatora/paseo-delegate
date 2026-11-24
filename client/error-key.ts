export function errorCodeKey(code: string): "errors.providerError" | "errors.waitTimeout" | "errors.helperMissing" | "errors.profileUnavailable" | "errors.callerMissing" | "errors.workspaceRequired" | "errors.emptyTask" | "errors.preparationFailed" | "errors.unknown" {
  switch (code) {
    case "provider_error": return "errors.providerError";
    case "wait_timeout": return "errors.waitTimeout";
    case "helper_missing": return "errors.helperMissing";
    case "profile_unavailable": return "errors.profileUnavailable";
    case "caller_missing": return "errors.callerMissing";
    case "workspace_required": return "errors.workspaceRequired";
    case "empty_task": return "errors.emptyTask";
    case "preparation_failed":
    case "delegate_error": return "errors.preparationFailed";
    default: return "errors.unknown";
  }
}
