import './styles.css';
import { clearLegacyStorage } from './legacy-storage';
import { DEFAULT_SCREENS, createApp } from './app';
import { SoundBoard, installClickSounds } from './audio/sfx';
import { connect } from './net';
import { GAME_NAME } from '@game/shared';

clearLegacyStorage();
document.title = GAME_NAME;
const nameEl = document.getElementById('game-name');
if (nameEl) nameEl.textContent = GAME_NAME;
const sound = new SoundBoard();
sound.installUnlock(window);
installClickSounds(document, sound);

void createApp(document.getElementById('app')!, connect(), DEFAULT_SCREENS, sound);
