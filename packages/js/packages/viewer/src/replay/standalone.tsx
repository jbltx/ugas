// Entry of the standalone replay page (replay.html, built into one file by vite.replay.config.ts).
// It imports the replay page only: no game viewer, three.js or rapier.
import { createRoot } from 'react-dom/client';
import '../style.css';
import { ReplayPage } from './Replay.tsx';

createRoot(document.getElementById('root')!).render(<ReplayPage />);
