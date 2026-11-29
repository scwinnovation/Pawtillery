import './styles.css';
import { DEFAULT_SCREENS, createApp } from './app';
import { SoundBoard, installClickSounds } from './audio/sfx';
import { connect } from './net';

const sound = new SoundBoard();
sound.installUnlock(window);
installClickSounds(document, sound);

void createApp(document.getElementById('app')!, connect(), DEFAULT_SCREENS, sound);
