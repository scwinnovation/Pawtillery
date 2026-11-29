# Pawtillery: drag to fire

Status: approved direction, 2026-11-29. A small feature, built before the combat-feel plan (`2026-11-29-pawtillery-combat-feel-design.md`).

## Why

The owner wants shots fired by dragging, with the mouse or a finger, as an extra way to shoot. The keyboard (↑↓ and hold Space), the FIRE button and the aim handle all stay.

A drag sets power exactly, so a player can repeat a perfect shot. The owner accepts that, ranked included, because players move and the wind changes, so the same shot rarely works twice.

## Approaches considered

- **A. Pull back like a slingshot** from your own cat: direction = angle, pull length = power, release fires. One gesture, but angle and power are coupled.
- **B. Aim first, then drag a power control:** power only, so it's precise, but it takes two steps.
- **C. Point toward the target:** like A, but your finger covers what you're aiming at. Dropped.

**Chosen: A and B together.** The owner asked whether coupling makes precision hard. It does, a little: short pulls wobble the angle, and fingers drift when they lift. So A gets the precision aids below, and B covers players who want to set the angle first.

## Design

### 1. Slingshot: pull back from your own cat

**Starting a pull**
- The drag starts with a press within **60 CSS px of my unit's body centre** on the screen, on my turn only (`BattleControls.active()` not null).
- On touch, the existing aim handle grabs within 70 px of its knob. Where the two areas overlap (zoomed out, as at the phone default zoom, the handle sits on the cat), a press goes to the nearer centre: nearer the knob aims, nearer the body centre pulls.
- A press anywhere else behaves exactly as today: a mouse drag pans, and on touch one finger pans and two pinch.

**Measuring the pull**
- The pull vector runs from the barrel pivot (on screen) to the pointer. The shot direction is the opposite of the pull.
- **Angle** = `angleFromDrag(pivot, mirror(pointer))`, which flips the facing the same way the aim handle does.
- **Power** = `clamp((dist − 24) / 200, 0, 1) × 100`, rounded to a whole number. Distances are in CSS px and independent of zoom.

**Dead zone**
- Below 24 px the angle and facing don't change, and power is 0.
- **Releasing inside the dead zone cancels**, so no shot is fired.

**Lift-off fix**
- The shot uses the angle and power sampled **60 ms before** the pointer was released: the latest sample at least 60 ms old, or the first sample if the drag was shorter.
- That same value is what the readout shows at release.

**On screen while pulling**
- A rubber band from the barrel pivot to the pointer.
- The existing short dotted guide shows the angle.
- A readout chip, **"42° · 67"**, offset 48 px up and toward the cat so a finger doesn't cover it, clamped inside the view.
- The HUD power bar and the FIRE ring fill as they do while charging.

**Interruptions**
- A second finger cancels the pull, with no shot, and becomes a pinch.
- The turn ending, the window losing focus, or `pointercancel` also cancel.
- ↑↓ and Space are ignored during a pull.

### 2. Power bar drag: power only

**The bar**
- Pressing the HUD power bar starts a power drag, on my turn only.
- The bar's touch area is at least 44 px tall on phones; the visible bar can stay thin.
- Power = the pointer's x position along the bar, as an absolute position from 0 to 100. Dragging past either end clamps.

**Aiming and releasing**
- The angle is untouched, and ↑↓ still aim during the drag with a mouse.
- Release fires, using the same 60 ms lift-off sampling.
- **Releasing with power below 2 cancels.** The readout chip sits above the HUD's centre column (the item bar over the power bar), following the pointer's x, so no item button covers it. It shows the live angle.

### 3. Controls API

`BattleControls` gains the following, all honouring the existing send rules (fire is idempotent per turn, the angle is flushed before firing):
- **`powerHold(power)`:** sets `charging = true` and `power` directly. The bar and FIRE ring follow, and the combat-feel plan's charge visuals read the same `charging` / `power`.
- **`fireAt(power)`**
- **`holdCancel()`**

Keyboard and FIRE-button charging are unchanged.

### 4. Not changing

- Server and protocol.
- Shot physics.
- The guide line's rule: it shows the angle only, never the arc or the landing point.

## Anti-goals

- Accidental shots: a camera pan or a tap must never fire.
- Breaking today's controls.
- A readout hidden under the finger.

## Left to the builder

- The rubber band's look (plain, ready for the combat-feel restyle).
- How the drag code is split between `input-touch.ts`, `input-keyboard.ts` and a shared helper.
- The first-time hint text, if any.

## Testing

**Unit tests**
- Pull → angle, power and facing, including the dead zone, the mirror and the clamps.
- The lift-off sampler.
- Controls `powerHold`, `fireAt` and `holdCancel`.
- Touch and mouse controllers, using `client/test/pointer.ts`:
  - A pull from the cat fires once.
  - A pull starting off the cat pans.
  - Releasing in the dead zone does not fire.
  - A second finger cancels.
  - The power bar drag keeps the angle and fires.
  - Not my turn does nothing.

**E2E**
- `e2e/match.spec.ts` fires at least one shot by mouse pull and one by power-bar drag.
