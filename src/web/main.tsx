import '@fontsource-variable/anek-devanagari/standard.css';
import '@fontsource/yatra-one/400.css';
import './styles/base.css';
import './styles/wall.css';
import './styles/mind.css';
import './styles/phone.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { connect } from './host.ts';

const root = createRoot(document.getElementById('root')!);
const host = await connect();
root.render(
  <StrictMode>
    <App host={host} />
  </StrictMode>,
);
