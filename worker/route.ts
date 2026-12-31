export interface RoomEnv {
  ROOMS: DurableObjectNamespace;
  ASSETS?: Fetcher;
}

// Single-origin Worker routing: static assets bypass the Worker completely
// via run_worker_first: ["/api/*"], and room WebSockets go straight to their DO.
export function routeRoom(request: Request, env: RoomEnv): Response | Promise<Response> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) {
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('LoduKing room server OK', { status: 200 });
  }
  const code = /^\/api\/rooms\/([A-Z0-9]{4,10})$/.exec(url.pathname)?.[1];
  if (!code || request.method !== 'GET') return new Response('Unknown room', { status: 404 });
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('WebSocket required', { status: 426 });
  }
  const origin = request.headers.get('Origin');
  if (
    origin &&
    origin !== url.origin &&
    origin !== 'https://loduking.vercel.app' &&
    origin !== 'https://lodu-nine.vercel.app'
  ) {
    return new Response('Origin not allowed', { status: 403 });
  }
  return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
}
