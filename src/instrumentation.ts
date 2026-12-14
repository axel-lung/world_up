import type { Instrumentation } from 'next';

/** The errors of pages, actions and routes: Next.js logs them, this tells the administrator. */
export const onRequestError: Instrumentation.onRequestError = async (_error, _request, { routePath, routeType }) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportServerError } = await import('./lib/server-errors');
  reportServerError(`${routeType} ${routePath}`);
};
