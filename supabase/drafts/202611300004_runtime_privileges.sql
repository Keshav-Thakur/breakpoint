-- Draft only. breakpoint_runtime must be a dedicated NOINHERIT login.
REVOKE ALL ON SCHEMA breakpoint_private FROM breakpoint_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA breakpoint_private FROM breakpoint_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA breakpoint_private FROM breakpoint_runtime;
GRANT USAGE ON SCHEMA breakpoint_private TO breakpoint_runtime;
GRANT EXECUTE ON FUNCTION breakpoint_private.login_learner(bytea, bytea, text, bytea) TO breakpoint_runtime;
GRANT EXECUTE ON FUNCTION breakpoint_private.lock_learner_session(bytea) TO breakpoint_runtime;
GRANT EXECUTE ON FUNCTION breakpoint_private.learner_session_info(bytea) TO breakpoint_runtime;
GRANT EXECUTE ON FUNCTION breakpoint_private.read_learner_workspace(bytea, text) TO breakpoint_runtime;
GRANT EXECUTE ON FUNCTION breakpoint_private.write_learner_workspace(bytea, text, bigint, jsonb) TO breakpoint_runtime;
GRANT EXECUTE ON FUNCTION breakpoint_private.revoke_learner_session(bytea) TO breakpoint_runtime;
