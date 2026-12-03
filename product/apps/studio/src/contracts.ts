export const pages = ['home', 'create', 'training', 'feedback', 'report', 'phrases', 'learning', 'methods', 'history'] as const;
export type Page = typeof pages[number];
export type RoomChoice = 'pair' | 'sameDevice' | 'material';
export type StartChoice = 'now' | 'later';

export function createIntent(choice: RoomChoice, start: StartChoice): 'sync' | 'async' | 'solo' | 'practice' {
  if (choice === 'material') return 'practice';
  if (choice === 'sameDevice') return 'solo';
  return start === 'later' ? 'async' : 'sync';
}

export function readStudioRoute(url: URL) {
  const roomId = url.searchParams.get('room') || null;
  const invite = !roomId && new URLSearchParams(url.hash.slice(1)).has('invite');
  const requestedPage = pages.find(page => page === url.searchParams.get('page'));
  const practice = !roomId && !invite && requestedPage === 'training' && url.searchParams.has('practice');
  const practiceId = practice ? url.searchParams.get('practice') : null;
  const page = invite || roomId && requestedPage !== 'feedback' ? 'training' : requestedPage ?? 'home';
  return { page, roomId, invite, practice, practiceRoomId: practiceId && practiceId !== '1' ? practiceId : null };
}
