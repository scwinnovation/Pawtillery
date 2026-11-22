import './styles.css';
import { createApp } from './app';
import { connect } from './net';

createApp(document.getElementById('app')!, connect());
