import type { ArtworkName } from './artwork';

/** Every object has a meaningful action; controls and service logos keep their own behaviour. */
export const artworkMotion = {
  research: 'scan', customer: 'people', tools: 'assemble', opportunity: 'target',
  roadmap: 'route', stages: 'route', 'task-detail': 'approve', 'weekly-review': 'turn',
  canvas: 'draw', layers: 'pages', connections: 'connect', calendar: 'calendar',
  team: 'people', specialists: 'people', computer: 'type', approval: 'approve',
  text: 'type', sticky: 'pages', flowchart: 'route', chart: 'chart', table: 'type',
  kanban: 'pages', timeline: 'route', frame: 'draw', image: 'draw', document: 'pages',
  folder: 'pages', quote: 'chat', branch: 'route', experiment: 'bubble', balance: 'balance',
  slides: 'pages', home: 'home', chat: 'chat', library: 'pages', settings: 'gear',
  bell: 'signal', microphone: 'signal', send: 'launch', attachment: 'connect',
  upload: 'upload', download: 'download', trash: 'bin', edit: 'draw', globe: 'orbit',
  clock: 'clock', idea: 'glow', rocket: 'launch', lock: 'approve', eye: 'scan',
  grid: 'assemble', company: 'home', database: 'type', terminal: 'type', billing: 'scan',
  warning: 'signal', play: 'launch', cursor: 'click', filter: 'filter', compass: 'compass',
  moon: 'orbit', sun: 'glow', hand: 'click', spark: 'glow', flag: 'route', cloud: 'upload',
  camera: 'scan', phone: 'signal', save: 'download', pin: 'click', heart: 'heart',
  award: 'glow', announcement: 'signal', currency: 'chart', power: 'approve', info: 'signal',
  hourglass: 'turn', 'search-document': 'scan', coffee: 'steam', cookie: 'glow', copy: 'pages', mail: 'mail',
  lightning: 'glow',
} as const satisfies Record<ArtworkName, string>;

export type ArtworkMotion = typeof artworkMotion[ArtworkName];
