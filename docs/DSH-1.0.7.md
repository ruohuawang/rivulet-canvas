# DSH integration in Canvas 1.0.7

## Conversation workflow

Successful inline creation returns `workflow.complete: true`,
`inlineReady: true`, `followUpRequired: false` and
`nextAction: continue_normal_response`. The assistant can provide its normal
answer. No read or export is needed to display the new canvas.
Use `finishTurn: true` to explicitly conclude the turn after successful inline
creation. Pending, preview, failed and non-inline results never conclude it.
The older `continueAfterCreate` flag is still accepted for requested follow-up
work. Setting both flags to true is rejected.

## Placement and host limitations

The public DSH `tool.call.toolview` keyed slot can replace the view for a tool
call. In the audited DSH source at
`e018ed8b99eca2bef24dcd5299146e4e9ab002c4`, `ToolCallTree` dispatches this
slot inside the tool-call node. The chat's `ChatNodeSeat` can hide process
members after a turn completes. The default detailed mode folds completed
turns, and standard mode also groups steps. The slot does not control that
outer disclosure. The public `conversation.chat.turnTail` slot remains
visible after the response, so this release retains the deduplicated
turn-tail cards. A guaranteed text A / canvas A / text B / canvas B layout
with all cards visible requires a host slot for artifact content in the
assistant message flow, or a host-provided visibility contract. No host DOM
is patched.

## Control writes and access

The owner route checks the document's bound controls, variable types,
numeric ranges and steps, select options and computation outputs before
committing. Revision conflicts and unsuccessful undo operations are surfaced.
The route also requires a document-and-session-bound bearer capability issued
by the plugin. A client-provided session ID alone does not authorize access.
The capability is carried in the tool result and sent in a request header.
Treat conversation history as sensitive. The local capability key is stored
in the Canvas store and must be retained with it.

DSH's owner connection authenticates the local owner but does not supply a
trusted conversation identity to this route. Anyone with the owner account,
the local key or a valid bearer capability can act within its scope. Existing
1.0.6 tool results do not contain capabilities. Their inline cards cannot be
opened through the new route. Use a portable canvas link or recreate the
canvas to obtain a new card. Portable links contain a snapshot and do not
contain the route capability.
