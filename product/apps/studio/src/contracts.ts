export const pages = ['home', 'create', 'training', 'feedback', 'report', 'phrases', 'learning', 'methods', 'history'] as const;
export type Page = typeof pages[number];
export type RoomChoice = 'pair' | 'sameDevice' | 'material';
export function createIntent(choice: RoomChoice): 'async' | 'solo' | 'practice' {
  if (choice === 'material') return 'practice';
  if (choice === 'sameDevice') return 'solo';
  return 'async';
}

export function readStudioRoute(url: URL) {
  const roomId = url.searchParams.get('room') || null;
  const invite = !roomId && new URLSearchParams(url.hash.slice(1)).has('invite');
  const requestedPage = pages.find(page => page === url.searchParams.get('page'));
  const practice = !roomId && !invite && requestedPage === 'training' && url.searchParams.has('practice');
  const practiceId = practice ? url.searchParams.get('practice') : null;
  const broadcastAttemptId = !roomId && !invite && !practice && requestedPage === 'training'
    ? url.searchParams.get('broadcast') || null : null;
  const page = invite || roomId && requestedPage !== 'feedback' ? 'training' : requestedPage ?? 'home';
  return { page, roomId, invite, practice, broadcastAttemptId,
    practiceRoomId: practiceId && practiceId !== '1' ? practiceId : null };
}
