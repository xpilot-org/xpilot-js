/** The #join overlay's buttons. Back stays visible while connecting too: the modal covers #bar, so it is the only way out of a hung connect. */
export type JoinMode = "connecting" | "error" | null;
export function joinButtons(mode: JoinMode) {
  return { retryHidden: mode !== "error", backHidden: !mode, backLabel: mode === "connecting" ? "Cancel" : "Back to servers" };
}
/** What #back does (after aborting any in-flight connect): go to the lobby, stop at the error state, or (off-lobby, on error) join again. */
export function backAction(mode: JoinMode, underLobby: boolean): "lobby" | "cancel" | "join" {
  return underLobby ? "lobby" : mode === "connecting" ? "cancel" : "join";
}
