/* Set values here when deploying. Keep secrets out of this file. */
window.CROWD_CONFIG = {
  apiBaseUrl: 'https://hiring-dev.internal.kloudspot.com/api',
  socketUrl: 'https://hiring-dev.internal.kloudspot.com',
  socketPath: '/socket.io',
  socketTransports: ['websocket', 'polling'],
  // Supply backend-specific event names here if they differ from the defaults.
  events: { alert: 'alert', occupancy: 'liveOccupancy' },
  // Set to a tenant or site identifier when the backend requires one.
  siteId: ''
};
