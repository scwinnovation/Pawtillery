/**
 * Mushroom: a golden chanterelle. One trumpet outline: the stem flares straight up into a funnel cap
 * whose top is a shallow dish with a wavy, upturned, ruffled rim; forked false gills run down from
 * the rim onto a stem that is plump at the face and tapers to its base. The face sits on the upper
 * stem just under the gills, and the hands rest at the stem's sides.
 */
import { OUTLINE } from '../palette';
import { ellipse, line, paint, path } from '../draw';
import { cel, part, type CharacterDesign } from './rig';

const MUSH = {
  cap: '#e8a536', capShade: '#bf7418', capDeep: '#a95f12', lip: '#9a5512', rimLight: '#ffe08f',
  body: '#f4b850', bodyShade: '#d38a26', bodyLight: '#ffd98a', ridge: '#c27420', iris: '#b05cff',
};
const DEG = Math.PI / 180;

/** The ruffled far rim, left tip to right tip: five lobes, the end ones curling up. */
const BACK_RIM =
  'C-43.5 -126 -37 -131.5 -29.5 -127 C-26 -133.5 -15 -133.5 -10 -128.5 C-5 -133.5 5 -133.5 10 -128.5 ' +
  'C15 -133.5 26 -133.5 29.5 -127 C37 -131.5 43.5 -126 41 -120';
/** The silhouette: stem, the funnel flaring out to the rim's tips, the far rim, and back down. */
const BODY = path(
  'M-17.5 -44 C-21.5 -56 -24 -68 -23 -80 C-22 -92 -19.5 -98 -21 -106 C-24 -112 -34 -114 -41 -120 ' + BACK_RIM +
  ' C34 -114 24 -112 21 -106 C19.5 -98 22 -92 23 -80 C24 -68 21.5 -56 17.5 -44Z',
);
/** The near rim, left tip to right tip, rippling down toward the viewer. */
const FRONT_RIM = path(
  'M-41 -120 C-39 -115 -33 -114 -28.5 -117 C-23 -112.5 -14 -112 -9.5 -115 C-4.5 -112 4.5 -112 9.5 -115 ' +
  'C14 -112 23 -112.5 28.5 -117 C33 -114 39 -115 41 -120',
);
/** The dish: the cap's top seen from just above, between the far and near rims. */
const DISH = path(
  'M-41 -120 ' + BACK_RIM +
  ' C39 -115 33 -114 28.5 -117 C23 -112.5 14 -112 9.5 -115 C4.5 -112 -4.5 -112 -9.5 -115 ' +
  'C-14 -112 -23 -112.5 -28.5 -117 C-33 -114 -39 -115 -41 -120Z',
);
/**
 * False gills: forked ridges from the near rim down onto the stem, converging. The middle ones stop
 * above the brows; the outer ones run further down the stem's sides.
 */
const RIDGES = path(
  [-30, -18, -6, 6, 18, 30].map((x) => {
    const jx = x * 0.82;
    const end = Math.abs(x) > 12 ? -96 : -102.5;
    return `M${jx - 4.5} -117 Q${jx - 1} -109 ${jx} -106 Q${jx + 1} -109 ${jx + 4.5} -117 ` +
      `M${jx} -106 Q${x * 0.66} ${(end - 106) / 2} ${x * 0.6} ${end}`;
  }).join(' '),
);

export const mushroom: CharacterDesign = {
  figure(ctx) {
    const b = BODY();
    cel(ctx, b, MUSH.body, MUSH.bodyShade, -5, 0);
    ctx.save();
    ctx.clip(b);
    // The underside in the rim's shadow, and the gills running down it.
    ellipse(ctx, 0, -116, 38, 6, MUSH.bodyShade);
    line(ctx, RIDGES(), MUSH.ridge, 1.9);
    // The dish, deepening toward its centre, with a pale-gold light along the far rim.
    const dish = DISH();
    paint(ctx, dish, MUSH.cap, 0);
    ctx.save();
    ctx.clip(dish);
    ellipse(ctx, 2, -121.5, 24, 5.5, MUSH.capShade);
    ellipse(ctx, 3, -120.5, 12, 2.6, MUSH.capDeep);
    line(ctx, BODY(), MUSH.rimLight, 3.5);
    // The caramel lip: the near rim's inner wall.
    line(ctx, FRONT_RIM(), MUSH.lip, 5);
    ctx.restore();
    // The upturned near rim catches the light.
    line(ctx, FRONT_RIM(), MUSH.rimLight, 6);
    ctx.restore();
    line(ctx, FRONT_RIM(), OUTLINE, 2.4);
    ellipse(ctx, -15, -70, 2.4, 6.5, MUSH.bodyLight, 0, 8 * DEG);
    paint(ctx, b, null, 3);
  },
  face: { eyeL: { x: -8.6, y: -85.5 }, eyeR: { x: 11.6, y: -85.5 }, eyeRadius: 8.5, mouth: { x: 1.5, y: -72.5 }, iris: MUSH.iris, blush: '#ff8fb4' },
  /** At the stem's sides, clear of the mouth. */
  hands: { fill: MUSH.body, light: '#fff1c9', x: 21 },
  parts: { body: [part(BODY)], decorations: [] },
};
