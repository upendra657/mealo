/** Mounted after storage checks; the runner sends real mouse/keyboard events. */
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { MealDial } from '../../src/ui/MealDial';
import type { SlotId } from '../../src/domain/slots';

function Controls() {
  const [slot, setSlot] = useState<SlotId>('lunch');
  const [confirmed, setConfirmed] = useState(0);
  return <div style={{ height: 600 }}>
    <MealDial value={slot} onChange={setSlot} onConfirm={() => setConfirmed(n => n + 1)} />
    <output id="control-result">{slot}:{confirmed}</output>
  </div>;
}
export function mountControls() {
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = '/src/styles.css'; document.head.append(link);
  const host = document.createElement('div'); host.id = 'control-tests'; document.body.append(host);
  createRoot(host).render(<Controls />);
}
