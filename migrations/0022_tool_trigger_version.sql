-- phase: expand
-- made_tool_triggers.tool_version: a trigger on a tool people made runs the version its owner set it on, and no other
-- (plan new 355: scheduled work stays bound to the authorized tool version). When the owner saves a new version, the
-- trigger's next run does not run it: the trigger is paused and says so, until its owner turns it back on for the new
-- version. Null for a catalogue tool (the registry ships it, nobody edits it). The triggers made before are bound to the
-- version their tool has now, the one they have been running. Additive: one new column; the release before ignores it.
ALTER TABLE made_tool_triggers ADD COLUMN IF NOT EXISTS tool_version integer;
UPDATE made_tool_triggers AS t SET tool_version = m.version
    FROM made_tools AS m
    WHERE t.tool_id = m.id AND t.owner_subject = m.owner_subject AND t.tool_version IS NULL;
