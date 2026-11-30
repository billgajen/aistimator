/**
 * Her tools' names, on their own: the list every other file reads (tools.ts declares what each
 * takes; knowledge-rules.ts builds its "this text is trying to use a tool" check from it, so a new
 * tool is covered the day it is added). Pure, and imports nothing.
 */
export const TOOL_NAMES = ['get_estimate', 'get_free_times', 'book_time', 'find_visit', 'change_visit', 'send_estimate', 'update_contact', 'request_person', 'take_message', 'note_for_team', 'look_up', 'end_call'] as const
export type ToolName = (typeof TOOL_NAMES)[number]
