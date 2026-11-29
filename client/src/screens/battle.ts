import { h, toast } from '../dom';
import { errorText, listen, request } from '../net';
import type { AppContext, Screen } from '../router';
import { scope } from '../scope';
import { BattleScene } from '../battle/scene';
import type { ResultsData } from './results';

/**
 * The battle screen: runs a `BattleScene` on the latest match snapshot and feeds it the match
 * messages and chat. app.ts remounts it whenever a snapshot arrives; while resuming, before the
 * snapshot, it says "Joining battle…". When the match is over and the last shot has played
 * out, it shows the results.
 */
export function battleScreen(): Screen {
  const s = scope();

  return {
    mount(root, ctx: AppContext) {
      const m = ctx.match;
      if (!m) {
        root.appendChild(joining(ctx, s));
        return;
      }
      const looks = Object.fromEntries(m.snapshot.units.map((c) => [c.id, c.look]));
      // Who plays signed in, with the badge they started with (the name plates show it; the
      // results show any change next to it), noted while they are in the room: a unit that leaves
      // mid-match keeps its badge.
      const accounts: NonNullable<ResultsData['accounts']> = {};
      const noteAccounts = () => {
        for (const mem of ctx.room?.members ?? []) {
          if (mem.accountId) accounts[mem.playerId] ??= { accountId: mem.accountId, rank: mem.rank };
        }
      };
      noteAccounts();
      // The same starting badges on the name plates (noted before the scene hears room.state).
      const scene = new BattleScene(root, ctx, m.snapshot, m.serverNow, {
        accounts,
        onResult: (result) => ctx.router.show('results', { result, looks, accounts } satisfies ResultsData),
      });
      s.add(listen(ctx.socket, 'room.state', s.guard(noteAccounts)));
      s.add(() => scene.dispose());
      // Handlers run only while mounted (the scope removes them on unmount).
      const on = s.guard;
      s.add(listen(ctx.socket, 'match.turn', on((p) => scene.onTurn(p))));
      s.add(listen(ctx.socket, 'match.shot', on((p) => scene.onShot(p))));
      s.add(listen(ctx.socket, 'match.walk', on((p) => scene.onWalk(p))));
      s.add(listen(ctx.socket, 'match.angle', on((p) => scene.onAngle(p))));
      s.add(listen(ctx.socket, 'match.selectShot', on((p) => scene.onSelectShot(p))));
      s.add(listen(ctx.socket, 'match.item', on((p) => scene.onItem(p))));
      s.add(listen(ctx.socket, 'match.events', on((p) => scene.onEvents(p))));
      s.add(listen(ctx.socket, 'match.end', on((p) => scene.onEnd(p))));
      s.add(listen(ctx.socket, 'chat.message', on((p) => scene.onChat(p))));
      s.add(listen(ctx.socket, 'room.state', on((p) => { if (p) scene.onRoomState(p); })));
      if (ctx.room) scene.onRoomState(ctx.room);
    },
    unmount() {
      s.dispose();
    },
  };
}

function joining(ctx: AppContext, s: ReturnType<typeof scope>): HTMLElement {
  const leave = h('button', {
    type: 'button',
    class: 'btn btn-red',
    on: {
      click: async () => {
        leave.disabled = true;
        const res = await request(ctx.socket, 'room.leave', {});
        if (!s.alive) return;
        leave.disabled = false;
        if (!res.ok) toast(errorText(res.error), 'error');
      },
    },
  }, 'Leave match');
  return h('main', { class: 'screen battle-joining' },
    h('section', { class: 'panel battle-joining-card' },
      h('h1', { class: 'logo small' }, 'Joining battle…'),
      h('p', { class: 'muted' }, 'Getting the latest from the battlefield.'),
      leave));
}
