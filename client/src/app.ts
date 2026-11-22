import type { SoundBoard } from './audio/sfx';
import { h } from './dom';
import { errorText, listen, loadToken, request, saveProfile, saveToken, type GameSocket } from './net';
import { Router, type AppContext, type ScreenFactory, type ScreenName } from './router';
import { battleScreen } from './screens/battle';
import { lobbyScreen, type LobbyData } from './screens/lobby';
import { nicknameScreen, type NicknameData } from './screens/nickname';
import { resultsScreen } from './screens/results';
import { roomScreen } from './screens/room';

export const DEFAULT_SCREENS: Partial<Record<ScreenName, ScreenFactory>> = {
  nickname: nicknameScreen,
  lobby: lobbyScreen,
  room: roomScreen,
  battle: battleScreen,
  results: resultsScreen,
};

const RESUME_SCREEN = { lobby: 'lobby', room: 'room', match: 'battle' } as const;

/**
 * Wires the app-wide socket events to the router and context, then shows the nickname screen.
 * Screens subscribe to what they render; navigation lives here, except the two steps only the
 * screens can time: the battle screen shows the results once the last shot has played out, and
 * the results screen goes back to the room once it has been up long enough.
 */
export function createApp(
  root: HTMLElement,
  socket: GameSocket,
  screens: Partial<Record<ScreenName, ScreenFactory>> = DEFAULT_SCREENS,
  sound?: SoundBoard,
): AppContext {
  const router = new Router(root, screens);
  const ctx: AppContext = { socket, me: null, router, room: null, lobby: null, match: null, sound };
  router.attach(ctx);
  /** The match on the battle screen is over: its results come before the room. */
  let ended = false;
  /** We asked the server to end our session, so its disconnect is expected (not a takeover). */
  let ending = false;

  /** Back to the nickname form, prefilled from the saved profile, with no automatic resume. */
  const toNickname = (data: NicknameData) => {
    ctx.me = null;
    ctx.room = null;
    ctx.match = null;
    ended = false;
    router.show('nickname', data);
  };

  ctx.endSession = async () => {
    ending = true;
    const res = await request(socket, 'session.end', {});
    if (!res.ok) {
      ending = false;
      return res;
    }
    saveToken(null);
    toNickname({ noResume: true });
    return res;
  };

  listen(socket, 'welcome', (w) => {
    ctx.me = w.you;
    saveToken(w.token);
    saveProfile({ nickname: w.you.nickname, look: w.you.look });
    // A session boundary: what we knew of the match is stale (a resume sends a fresh snapshot),
    // and so is the room unless we're still in one (room.state follows).
    ctx.match = null;
    ended = false;
    if (w.resume === 'lobby') ctx.room = null;
    // Resuming into a match, the battle screen says "Joining battle…" until match.snapshot remounts it.
    const target = RESUME_SCREEN[w.resume];
    if (router.current !== target) router.show(target);
  });

  listen(socket, 'lobby.state', (s) => {
    ctx.lobby = s;
  });

  listen(socket, 'room.state', (s) => {
    ctx.room = s;
    if (!s || s.status === 'waiting') ctx.match = null;
    if (!ctx.me) return;
    const cur = router.current;
    if (!s) {
      if (cur === 'room' || cur === 'battle' || cur === 'results') router.show('lobby');
    } else if (cur === 'lobby') {
      router.show('room');
    } else if (cur === 'battle' && s.status === 'waiting' && !ended) {
      // Back to waiting with no result to show (we joined too late to see it).
      router.show('room');
    }
  });

  listen(socket, 'kicked', () => {
    ctx.room = null;
    router.show('lobby', { notice: 'The host removed you from the room.' } satisfies LobbyData);
  });

  // Both carry the whole match: (re)mount the battle screen on it, so it never starts from a
  // missing or stale snapshot.
  listen(socket, 'match.start', (m) => {
    ctx.match = m;
    ended = !!m.snapshot.result;
    router.show('battle');
  });

  listen(socket, 'match.snapshot', (m) => {
    ctx.match = m;
    ended = !!m.snapshot.result;
    router.show('battle');
  });

  listen(socket, 'match.end', () => {
    ended = true;
  });

  // Connection banner and automatic session resume after a dropped connection.
  const banner = h('div', { class: 'net-banner', role: 'status', hidden: true }, 'Reconnecting…');
  // The server only drops a socket itself when the same session says hello elsewhere (another
  // tab or window sharing the token). socket.io won't auto-reconnect then: offer to take it back.
  const playHere = h('button', {
    type: 'button',
    class: 'btn btn-yellow btn-big',
    on: { click: () => { showTakeover(false); socket.connect(); } },
  }, 'Play here');
  const takeover = h('div', { class: 'takeover', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'takeover-title', hidden: true },
    h('div', { class: 'panel takeover-card' },
      h('h2', { id: 'takeover-title', class: 'modal-title' }, 'Pawtillery is open in another tab'),
      h('p', { class: 'muted' }, 'Your cat can only play in one place at a time.'),
      playHere));
  document.body.append(banner, takeover);
  /** While shown, the UI underneath is inert (no clicks, no focus) so stale intents can't queue. */
  const showTakeover = (show: boolean) => {
    takeover.hidden = !show;
    root.toggleAttribute('inert', show);
    if (show) playHere.focus();
  };
  socket.on('disconnect', (reason) => {
    if (reason === 'io server disconnect') {
      banner.hidden = true;
      if (ending) {
        // Our own session.end: connect a fresh socket for the next hello.
        ending = false;
        socket.connect();
        return;
      }
      showTakeover(true);
    } else {
      banner.hidden = false;
    }
  });
  socket.on('connect_error', () => { banner.hidden = false; });
  socket.on('connect', () => {
    banner.hidden = true;
    showTakeover(false);
    const me = ctx.me;
    if (!me) return; // first connection: the nickname screen says hello
    void request(socket, 'hello', { nickname: me.nickname, look: me.look, token: loadToken() ?? undefined }).then((res) => {
      if (res.ok) return; // `welcome` routes
      if (res.error === 'session-expired') saveToken(null);
      toNickname({ error: errorText(res.error), noResume: true });
    });
  });

  router.show('nickname');
  return ctx;
}
