// Minimal ambient declaration so `import("ws")` type-checks without @types/ws
// (which would pull @types/node globals that clash with the DOM lib). `ws`'s
// WebSocket implements the browser WebSocket API surface this SDK uses.
declare module "ws" {
  const WebSocketImpl: typeof WebSocket;
  export default WebSocketImpl;
}
