import { createEchoMapServer } from './app.js';

const port = Number(process.env.PORT) || 3001;
const { server } = createEchoMapServer({ seedIfMissing: true });

server.listen(port, '0.0.0.0', () => {
  console.log(`EchoMap API & WebSocket server listening on http://0.0.0.0:${port}`);
});
