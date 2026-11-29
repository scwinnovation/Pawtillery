import { GAME_NAME, type AccountSummary, type ErrorCode } from '@game/shared';
import { AUTH_PARAMS, authErrorNotice, fetchMe, savedNotice, signOut } from './account';
import type { SoundBoard } from './audio/sfx';
import { h, toast } from './dom';
import {
  clearProfile, errorText, listen, loadProfile, loadToken, request, saveProfile, saveToken, type GameSocket,
} from './net';
import { Router, type AppContext, type ScreenFactory, type ScreenName } from './router';
import { battleScreen } from './screens/battle';
import { lobbyScreen, type LobbyData } from './screens/lobby';
import { nicknameScreen, type NicknameData } from './screens/nickname';
import { openProfile } from './screens/profile';
import { resultsScreen } from './screens/results';
import { roomScreen } from './screens/room';
import { signupScreen, type SignupData } from './screens/signup';

export const DEFAULT_SCREENS: Partial<Record<ScreenName, ScreenFactory>> = {
  nickname: nicknameScreen,
  signup: signupScreen,
  lobby: lobbyScreen,
  room: roomScreen,
  battle: battleScreen,
  results: resultsScreen,
};

const RESUME_SCREEN = { lobby: 'lobby', room: 'room', match: 'battle' } as const;

/**
 * Wires the app-wide socket events to the router and context, then boots: asks `/auth/me` who this
 * browser is and shows the lobby (signed in), the signup step (a sign-in waiting for its nickname)
 * or the nickname screen (a guest, or the server couldn't say). Resolves once that first screen
 * is chosen. Screens subscribe to what they render; navigation lives here, except the two steps
 * only the screens can time: the battle screen shows the results once the last shot has played
 * out, and the results screen goes back to the room once it has been up long enough.
 */
export async function createApp(
  root: HTMLElement,
  socket: GameSocket,
  screens: Partial<Record<ScreenName, ScreenFactory>> = DEFAULT_SCREENS,
  sound?: SoundBoard,
): Promise<AppContext> {
  const router = new Router(root, screens);
  const ctx: AppContext = { socket, me: null, account: null, router, room: null, lobby: null, match: null, rewards: null, sound };
  router.attach(ctx);
  // Before the first screen: the lobby reads it as it renders.
  ctx.openProfile = (accountId, onClose) => openProfile(ctx, accountId, onClose);
  /** The match on the battle screen is over: its results come before the room. */
  let ended = false;
  /** We asked the server to end our session, so its disconnect is expected (not a takeover). */
  let ending = false;
  /** The server said this socket's sign-in is gone (`session.revoked`): its drop is a sign-out, not a takeover. */
  let revoked = false;

  /** The account changed: keep our own profile (nickname, look, rank) in step with it. */
  const setAccount = (a: AccountSummary) => {
    ctx.account = a;
    if (ctx.me) ctx.me = { ...ctx.me, nickname: a.nickname, look: { coat: a.look.coat, scarf: a.look.scarf }, accountId: a.id, rank: a.rank };
  };

  /** Drops the socket and opens a fresh one, whose handshake carries the browser's cookie as it is now. */
  const reconnect = () => {
    socket.disconnect();
    socket.connect();
  };

  /** Back to the nickname form, prefilled from the saved profile, with no automatic resume. */
  const toNickname = (data: NicknameData) => {
    ctx.me = null;
    ctx.account = null;
    ctx.room = null;
    ctx.match = null;
    ctx.rewards = null;
    ended = false;
    router.show('nickname', data);
  };

  /** A resume hello was refused: back to the form, saying why. */
  const helloFailed = (error: ErrorCode | 'timeout', signedIn: boolean) => {
    if (error === 'session-expired') saveToken(null);
    toNickname({ error: errorText(error), noResume: true });
    // A signed-in socket hears session-expired when it was signed out elsewhere, and the server
    // drops it: start a clean socket now, so that drop doesn't look like a takeover.
    if (signedIn && error === 'session-expired') reconnect();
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

  /** After a signup the browser's cookie still has the pending hour, though the session now lasts 30 days. */
  let cookieStale = false;
  let renewing: Promise<void> | null = null;
  /**
   * `/auth/me` hands the browser the 30-day cookie: up to `attempts` tries while the server can't
   * be reached (after signup: twice; then once more on each reconnect, until it answers). One
   * renewal at a time.
   */
  const renewCookie = (attempts: number): Promise<void> => {
    cookieStale = true;
    renewing ??= (async () => {
      for (let attempt = 0; attempt < attempts && cookieStale; attempt++) {
        const me = await fetchMe();
        if (me === null) continue; // unreachable: try again
        cookieStale = false; // answered: renewed, or there is nothing left to renew
        if (me.account) setAccount(me.account);
      }
    })().finally(() => { renewing = null; });
    return renewing;
  };

  /**
   * Signed out from elsewhere (another tab, an expired session, a switch to another account): the
   * account's session token and its reserved nickname are no use to a guest. Keep the look.
   */
  const signedOutByServer = () => {
    saveToken(null);
    const saved = loadProfile();
    if (saved) saveProfile({ nickname: '', look: saved.look });
    toNickname({ noResume: true });
    toast('You were signed out');
  };

  ctx.signOut = async () => {
    // From here a server-side drop is ours (the cookie session ends first), never a takeover.
    ending = true;
    if (!(await signOut())) {
      ending = false;
      toast("Couldn't sign out. Check your connection and try again.", 'error');
      return;
    }
    // The account's nickname is reserved: a guest can't use it, so don't prefill it. Keep the look.
    const saved = loadProfile();
    if (saved) saveProfile({ nickname: '', look: saved.look });
    const res = await ctx.endSession!();
    if (res.ok) return;
    // The cookie is gone but the socket session didn't end: start over on a socket without it.
    saveToken(null);
    toNickname({ noResume: true });
    reconnect();
  };

  ctx.deleteAccount = async () => {
    // The server drops the socket once the account is gone: that drop is ours, not a takeover.
    ending = true;
    const res = await request(socket, 'account.delete', { confirm: 'DELETE' });
    if (!res.ok) {
      ending = false;
      // No answer: the account may be gone already, so forget the saved name and look anyway.
      if (res.error === 'timeout') clearProfile();
      return res;
    }
    // Nothing of the unit stays behind: no token, no saved name or look, no cookie.
    saveToken(null);
    clearProfile();
    void signOut();
    toNickname({ noResume: true });
    return res;
  };

  ctx.finishSignup = async (nickname, look) => {
    // finishSignup needs a session: resume the saved guest (its seat, if any), or start one.
    if (!ctx.me) {
      const token = loadToken();
      let res = await request(socket, 'hello', token ? { nickname, look, token } : { nickname, look });
      if (!res.ok && res.error === 'session-expired' && token) {
        saveToken(null);
        res = await request(socket, 'hello', { nickname, look });
      }
      if (!res.ok) return res;
    }
    const res = await request(socket, 'account.finishSignup', { nickname, look });
    if (!res.ok) return res;
    setAccount(res.value as AccountSummary);
    await renewCookie(2);
    if (router.current === 'signup') router.show(ctx.room ? 'room' : 'lobby');
    return res;
  };

  ctx.cancelSignup = async () => {
    // Best effort: an unfinished signup lapses within the hour anyway.
    await signOut();
    // A fresh socket without the pending cookie; a guest session we already have resumes on it.
    if (ctx.me) {
      router.show(ctx.room ? 'room' : 'lobby');
      reconnect();
    } else {
      reconnect();
      router.show('nickname');
    }
  };

  listen(socket, 'welcome', (w) => {
    ctx.me = w.you;
    if (w.you.accountId === undefined) ctx.account = null;
    saveToken(w.token);
    saveProfile({ nickname: w.you.nickname, look: w.you.look });
    // A session boundary: what we knew of the match is stale (a resume sends a fresh snapshot),
    // and so is the room unless we're still in one (room.state follows).
    ctx.match = null;
    ended = false;
    if (w.resume === 'lobby') ctx.room = null;
    // Mid-signup the guest session is a step on the way: the signup step routes once the account exists.
    if (router.current === 'signup') return;
    // Resuming into a match, the battle screen says "Joining battle…" until match.snapshot remounts it.
    const target = RESUME_SCREEN[w.resume];
    if (router.current !== target) router.show(target);
  });

  listen(socket, 'account.state', (a) => setAccount(a));

  // Always followed by the server dropping this socket (see the disconnect handler).
  listen(socket, 'session.revoked', () => {
    revoked = true;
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
    ctx.rewards = null;
    ended = !!m.snapshot.result;
    router.show('battle');
  });

  listen(socket, 'match.snapshot', (m) => {
    ctx.match = m;
    // A match still running has no rewards yet; one that is over may have had them already.
    if (!m.snapshot.result) ctx.rewards = null;
    ended = !!m.snapshot.result;
    router.show('battle');
  });

  listen(socket, 'match.end', () => {
    ended = true;
    // This match's rewards follow the end; anything kept before it is an older match's.
    ctx.rewards = null;
  });

  // Usually during the battle's end beat: kept for the results screen.
  listen(socket, 'match.rewards', (r) => {
    ctx.rewards = r;
  });

  // Connection banner and automatic session resume after a dropped connection.
  const banner = h('div', { class: 'net-banner', role: 'status', hidden: true }, 'Reconnecting…');
  // Besides our own session.end and a revoked sign-in (`session.revoked` first), the server only
  // drops a socket when the same session says hello elsewhere (another tab or window sharing the
  // token). socket.io won't auto-reconnect then: offer to take it back.
  const playHere = h('button', {
    type: 'button',
    class: 'btn btn-yellow btn-big',
    on: { click: () => { showTakeover(false); socket.connect(); } },
  }, 'Play here');
  const takeover = h('div', { class: 'takeover', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'takeover-title', hidden: true },
    h('div', { class: 'panel takeover-card' },
      h('h2', { id: 'takeover-title', class: 'modal-title' }, `${GAME_NAME} is open in another tab`),
      h('p', { class: 'muted' }, 'Your unit can only play in one place at a time.'),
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
      if (revoked) {
        // Signed out elsewhere: back to the nickname form on a fresh socket (no cookie session now).
        revoked = false;
        signedOutByServer();
        socket.connect();
        return;
      }
      showTakeover(true);
    } else if (reason !== 'io client disconnect') {
      // (A client disconnect is our own `reconnect()`, back in a moment.)
      banner.hidden = false;
    }
  });
  socket.on('connect_error', () => { banner.hidden = false; });
  socket.on('connect', () => {
    // A new socket: a revoke heard on the old one doesn't explain this one's drops.
    revoked = false;
    banner.hidden = true;
    showTakeover(false);
    if (cookieStale && ctx.account) void renewCookie(1);
    const me = ctx.me;
    if (!me) return; // first connection: the nickname screen says hello
    const signedIn = ctx.account !== null;
    void request(socket, 'hello', { nickname: me.nickname, look: me.look, token: loadToken() ?? undefined }).then((res) => {
      if (!res.ok) helloFailed(res.error, signedIn);
    });
  });

  /** Signed in: no nickname form. The server takes the account's nickname and look, whatever we send. */
  const signedInHello = async (a: AccountSummary) => {
    const token = loadToken();
    const look = { coat: a.look.coat, scarf: a.look.scarf };
    const res = await request(socket, 'hello', token ? { nickname: a.nickname, look, token } : { nickname: a.nickname, look });
    if (!res.ok) helloFailed(res.error, true); // on success `welcome` routes
  };

  root.replaceChildren(h('p', { class: 'boot-splash', role: 'status' }, 'Loading…'));
  // The sign-in redirects leave notices in the query string: read them, then take them (only them)
  // out of the address bar. Other parameters (`?e2e`) stay for whoever reads them later.
  const params = new URLSearchParams(location.search);
  if (AUTH_PARAMS.some((k) => params.has(k))) {
    // Untouched parameters keep their exact text (`?e2e` stays `?e2e`, not `?e2e=`).
    const isOurs = (part: string) => (AUTH_PARAMS as readonly string[]).includes(new URLSearchParams(part).keys().next().value ?? '');
    const query = location.search.slice(1).split('&').filter((part) => part !== '' && !isOurs(part)).join('&');
    history.replaceState(history.state, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  }
  const me = await fetchMe();
  if (me?.account) {
    setAccount(me.account);
    if (params.get('saved') === '1') toast(savedNotice(me.account.nickname));
    void signedInHello(me.account);
  } else if (me?.pendingSignup || (me === null && params.get('signup') === '1')) {
    router.show('signup', { provider: me?.pendingSignup?.provider } satisfies SignupData);
  } else {
    // A guest, or /auth/me is unreachable: Phase 1's boot.
    router.show('nickname');
  }
  const authError = authErrorNotice(params);
  if (authError) toast(authError.text, authError.kind);
  return ctx;
}
