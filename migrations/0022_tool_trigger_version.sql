-- phase: expand
-- made_tool_triggers.tool_version: a trigger on a tool people made runs the version its owner said yes to, and no other
-- (plan new 355: scheduled work stays bound to the authorized tool version). When the owner saves a new version, the
-- trigger's next run does not run it: the trigger is paused and says so, until its owner says yes to the new version.
-- Null for a catalogue tool (the registry ships it, nobody edits it). The triggers made before stay null (unbound): which
-- version their owner meant cannot be told now (they may have edited the tool since), so each runs nothing until its owner
-- says yes to a version (made/triggers.js versionState 'unbound'). Additive: one new column; the release before ignores it.
ALTER TABLE made_tool_triggers ADD COLUMN IF NOT EXISTS tool_version integer;
