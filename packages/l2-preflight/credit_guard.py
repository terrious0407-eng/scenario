def require(condition, code):
    if not condition:
        raise RuntimeError(code)

def check_settings(settings):
    require(isinstance(settings,dict), "AGY_SETTINGS_INVALID")
    require(settings.get("useG1Credits") is None or settings.get("useG1Credits") is False, "AGY_CREDITS_ON_OR_INVALID")
    require(not settings.get("gcp"), "AGY_GCP_PROJECT_FORBIDDEN")
    return "local_explicit_off" if settings.get("useG1Credits") is False else "owner_attested_off"
