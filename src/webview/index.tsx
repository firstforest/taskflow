import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import TaskScheduler from './TaskScheduler';

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <TaskScheduler />
    </StrictMode>
  );
}
