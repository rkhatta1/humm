import { StrictMode, createElement, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';

import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Renderer root element was not found');

const surface = new URLSearchParams(window.location.search).get('surface');
const isApp = surface === 'app';
document.documentElement.dataset.surface = isApp ? 'app' : 'overlay';

const loadSurface = async (): Promise<ComponentType> =>
  isApp
    ? import('./renderer/app').then(({ HummApp }) => HummApp)
    : import('./renderer/overlay').then(({ HummOverlay }) => HummOverlay);

void loadSurface().then((Surface) => {
  createRoot(root).render(
    <StrictMode>{createElement(Surface)}</StrictMode>,
  );
});
