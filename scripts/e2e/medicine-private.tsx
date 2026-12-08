import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { MedFormScreen } from '../../src/ui/MedForm';
import { addMedicine, blankMedForm, draftFromMedicine, editMedicine, medicineDetail, type MedForm } from '../../src/domain/medications';
import { collectMeds } from '../../src/domain/medsync';

export async function medicinePrivate(check: (name: string, ok: boolean) => void) {
  const form: MedForm = { ...blankMedForm(), name: 'Private edit fixture', private: true,
    doses: [{ amount: 1, unit: 'tablet', time_of_day: 'morning', meal: 'after' }],
    ingredients: [{ name: 'Private fixture ingredient', strength_text: null }] };
  const id = await addMedicine(form);
  const original = (await medicineDetail(id))!;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let saved: MedForm | undefined;
  try {
    flushSync(() => root.render(<MedFormScreen mode="edit" initial={draftFromMedicine(original)} sickness={null} backLabel="Back" onBack={() => {}} onSave={async f => { saved = f; }} />));
    const input = host.querySelector('#med-name') as HTMLInputElement;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Private renamed fixture');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Save')!.click();
    check('medicine edit form preserves privacy on rename', saved?.private === true);
  } finally {
    root.unmount();
    host.remove();
  }
  // Even a stale caller cannot publish a private product through Edit.
  await editMedicine(id, { ...form, name: 'Private renamed fixture', private: false });
  const renamed = (await medicineDetail(id))!;
  check('private medicine rename remains private in storage', renamed.product?.private === 1 && renamed.product.id !== original.product?.id);
  await editMedicine(id, { ...draftFromMedicine(renamed), strength: 'fixture strength', private: false });
  const changed = (await medicineDetail(id))!;
  check('private medicine strength edit remains private', changed.product?.private === 1);
  const wire = JSON.stringify(await collectMeds(0));
  check('renamed private medicine and ingredients never enter sync payload', !wire.includes('Private renamed fixture') && !wire.includes('Private fixture ingredient'));

  const sharedId = await addMedicine({ ...form, name: 'Shared collision fixture', private: false, ingredients: [] });
  const sharedBefore = JSON.stringify(await medicineDetail(sharedId));
  const privateBefore = JSON.stringify(await medicineDetail(id));
  let refused = false;
  try {
    await editMedicine(id, { ...form, name: 'Shared collision fixture' });
  } catch (e) {
    refused = e instanceof Error && e.message.includes('shared medicine');
  }
  check('private edit refuses collision with shared product', refused);
  check('refused privacy collision leaves shared and personal records unchanged', JSON.stringify(await medicineDetail(sharedId)) === sharedBefore && JSON.stringify(await medicineDetail(id)) === privateBefore);
}
