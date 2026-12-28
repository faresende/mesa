// Invented review material only. No account, storage or network is needed.
export const project = { id: 'garden', name: 'Garden', stand: 'The seed catalogue is ready for review. Search is being built; the printed index waits for a decision.', updated_at: '2026-06-14', repos: ['https://example.com/garden/catalogue'], source_url: 'https://example.com/garden/status' }
const base = { id: 1, project_id: 'garden', type: 'approve', state: 'open', title: 'Review the seed catalogue', detail: 'The new catalogue makes seed varieties easier to compare.', steps: [], options: [], links: [], logged_by: 'Assistant', updated_at: '2026-06-14T12:00:00Z', created_at: '2026-06-12T12:00:00Z' }
export const longApproval = `The revised seed catalogue is ready for a final look. Six changes make the growing notes easier to use in the field.

Approving accepts these six recommendations. The catalogue will be published after the pull request is merged. Send it back with a comment to change a recommendation.

What changes:
1. Put the season first: each variety begins with its sowing window, followed by the expected harvest. A reader can compare two varieties without opening another page. The window is a guide rather than a promise; the growing notes still explain how soil and local weather affect the result.
2. Keep the growing notes together: soil, watering and light requirements share one section below the photograph. The short overview stays visible while the longer notes follow underneath. This gives a reader a predictable place to return when they need to check a detail during planting.
3. Make quantities explicit: the packet count sits beside the variety name and uses the same unit throughout. Descriptions keep their original wording below it. A packet with a variable count says so clearly, so the catalogue does not imply a precision that the supplier cannot provide.
4. Label the reference photographs: each photograph identifies the stage of growth it shows. A seedling and a mature plant can look very different, so this extra context matters. The caption belongs to the photograph and remains attached when the page is printed or read on a narrow phone.
5. Keep unavailable varieties visible: an unavailable variety remains in the index with a plain explanation and a link to the next sowing season. It does not disappear from saved growing plans. This lets a reader understand an older note without mistaking it for a current offer.
6. Print a useful field sheet: the printed version includes the growing notes, quantities and source addresses. Navigation and interactive controls are left out. A blank margin gives the reader room to record a sowing date, and the variety name repeats on each sheet for easy sorting.

## Background
The earlier catalogue put the full description before the growing window. Readers had to scan several paragraphs to find the one date they needed. These changes keep every existing description and move the practical information closer to the name.

The review includes **print and phone layouts**. The source notes remain at https://example.com/garden/catalogue/review and the pull request is listed with the approval.`
const paragraph = 'The catalogue needs a careful reading before the next planting season because small differences in wording can change how a reader understands the growing instructions and the quantity in each packet. The current version keeps all the reference notes together and gives each variety enough room to explain its season, soil and watering needs. '
const unstructured = (paragraph.repeat(3)).slice(0, 899) + '.'
const sixSteps = [
  'Open the catalogue: visit https://example.com/garden/catalogue and choose the draft for the coming season.',
  'Prepare the local preview:\n```sh\nnpm run preview\n```\nKeep this terminal open while you review.',
  'Check the packet counts: compare the six varieties with the reference at https://example.com/garden/reference.',
  'Print one field sheet: confirm that the sowing window and the source address are both readable.',
  'Run the print check:\n```sh\nnpm run check -- --print\n```\nThe command should finish without errors.',
  'Record the result: write any changes below, then mark the task done.'
]
const run = { id: 8, state: 'finished', text: 'The last run ended on 14 Jun.', note: 'The catalogue index is complete. Next, connect the search results to the variety pages.', session_url: 'https://example.com/garden/runs/8' }
export const fixtures = {}
let nextId = 1
function add(name, label, patch = {}, context = {}) {
  fixtures[name] = { label, item: { ...base, ...patch, id: nextId++ }, context: { project, today: '2026-06-15', projectIndex: (nextId - 2) % 7, author: 'Assistant, 12 Jun', hasComputer: true, startable: true, ...context } }
}
add('approval-long', 'Approval / six recommendations', { category: 'improvement', detail: longApproval, merge_url: 'https://example.com/garden/catalogue/pull/12', links: [{ label: 'Review notes', url: 'https://example.com/garden/review' }] }, { shot: 'wide' })
add('approval-plain', 'Approval / unstructured 900 characters', { detail: unstructured }, { shot: 'wide' })
add('approval-short', 'Approval / two lines', { detail: 'The new catalogue is ready.\nApproving publishes the revised edition.' }, { shot: 'wide' })
add('approval-tall', 'Approval / phone proof', { category: 'bug' }, { shot: 'tall' })
add('approval-wide', 'Approval / wide proof', {}, { shot: 'wide' })
add('approval-preview', 'Approval / preview only', { links: [{ label: 'Explore the revised catalogue', url: 'https://example.com/garden/preview' }] })
add('approval-missing', 'Approval / missing proof')
add('approval-missing-consequence', 'Approval / missing proof, known consequence', { detail: 'The revised catalogue is ready.\n\nApproving publishes the revised edition.' })
add('approval-long-title', 'Approval / 200 character title', { title: 'Review the revised seed catalogue with its growing notes, seasonal planting windows, pack quantities, reference photographs and printable field sheets before the next edition is published for readers.'.padEnd(200, ' '), detail: 'The full draft is ready.\nApproving publishes the revised edition.' }, { shot: 'wide' })
add('approval-long-words', 'Approval / long words and addresses', { title: 'Review extraordinarilylongunbrokencatalogueidentifiersbeforepublication', detail: 'The revised catalogue is ready.\n\nReference: https://example.com/garden/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz?edition=abcdefghijklmnopqrstuvwx\n\nApproving publishes the catalogue.', links: [{ label: 'https://example.com/garden/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz', url: 'https://example.com/garden/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz' }] }, { shot: 'wide' })
add('approval-no-computer', 'Approval / merge without a computer', { merge_url: 'https://example.com/garden/catalogue/pull/12', detail: 'The catalogue is ready for review.\n\nApproving accepts this version.' }, { hasComputer: false, shot: 'wide' })
add('approval-deferred', 'Approval / deferred', { deferred_until: '2026-07-01' }, { deferred: true, deferredLabel: '1 Jul', shot: 'wide' })
add('approval-overdue', 'Approval / overdue and blocking', { due: '2026-06-10', blocks: 'The printed planting guide cannot be finished until this is reviewed.' }, { dueLabel: '10 Jun', shot: 'tall' })
add('approval-idle', 'Approval / idle', {}, { idleDays: 26, shot: 'wide' })
add('do-six', 'To do / six steps', { category: 'upkeep', type: 'do', title: 'Check the catalogue before printing', detail: 'Work through one field sheet, from preview to print.\n\nBackground: the printer needs the final page size before the next batch can be prepared.', steps: sixSteps, links: [{ label: 'Catalogue preview', url: 'https://example.com/garden/catalogue' }] })
add('do-blocked', 'To do / overdue and blocked', { type: 'do', title: 'Choose the paper size', detail: 'The printer needs one page size.\n\nUse the reference sheet to compare the two formats.', steps: ['Open https://example.com/garden/print.', 'Choose the size you can carry into the garden.'], due: '2026-06-10', blocks: 'Printing the field sheets' }, { dueLabel: '10 Jun' })
add('do-no-steps', 'To do / one action', { type: 'do', title: 'Check the growing window', detail: 'Confirm the sowing date against the reference notes.', steps: ['Read https://example.com/garden/reference and add the confirmed date below.'] })
add('decision-four', 'Decision / four options', { type: 'decide', title: 'Which format should the field sheet use?', detail: 'Choose the format you would carry while planting.\n\nThe sheet must fit the growing notes and leave room for a handwritten sowing date. Printing on both sides saves paper but makes quick reference harder.', options: [
  { label: 'A single folded sheet', note: 'Fits in a pocket and opens flat beside the planting tray.', recommended: true },
  { label: 'A full page', note: 'More room for notes; needs a clipboard to stay tidy.' },
  { label: 'Two small pages', note: 'Separates the growing guide from the planting record.' },
  { label: 'Keep it on the phone', note: 'Always current, but needs a charged device in the garden.' },
] })
add('decision-empty', 'Decision / no proposed options', { type: 'decide', title: 'What should the first field sheet cover?', detail: 'Name the growing task that needs the clearest instructions.\n\nThe first sheet will establish the format for the rest of the catalogue.' })
add('decision-draft', 'Decision / saved draft', { ...fixtures['decision-four'].item }, { draft: 'Use a folded sheet, with the sowing date on the front.' })
for (const state of ['queued', 'flight', 'parked']) add(`feature-${state}`, `Feature / ${state}`, { category: 'new', type: 'feature', state, title: 'Add variety search', detail: 'Find a seed variety by name or sowing month.\n\nThe agent will connect the catalogue index to the variety pages, add keyboard navigation and check the empty result state.\n\n## Acceptance\n- Every result opens the matching variety.\n- A search with no match suggests clearing the month filter.' }, { run })
add('feature-paused', 'Feature / agents paused', { type: 'feature', state: 'queued', title: 'Prepare the printed index', detail: 'Generate the index from the catalogue names.' }, { held: true, run })
add('feature-unserved', 'Feature / no agent', { type: 'feature', state: 'queued', title: 'Prepare the printed index', detail: 'Generate the index from the catalogue names.' }, { startable: false, run })
add('feature-failed', 'Feature / failed run', { type: 'feature', state: 'queued', title: 'Retry the catalogue export', detail: 'Create a printable copy of the catalogue.\n\nThe agent will inspect the failed export and rerun it after the missing reference is restored.' }, { run: { id: 9, state: 'failed', text: 'The last run failed.', note: 'The catalogue export stopped before writing a file.', error: 'A reference image was unavailable. Restore it, then try again.', session_url: 'https://example.com/garden/runs/9' } })
add('feature-starting', 'Feature / waiting for pickup', { type: 'feature', state: 'queued', title: 'Build the growing calendar', detail: 'Put each variety in its sowing month.' }, { starting: true, run: { state: 'waiting', text: 'Starts when the current run in this project ends.' } })
add('feature-idle', 'Feature / idle and deferred', { type: 'feature', state: 'queued', title: 'Prepare the winter catalogue', detail: 'Bring the winter varieties into the same format.', deferred_until: '2026-10-01' }, { deferred: true, idleDays: 24, run })
add('do-startable', 'To do / hand to an agent', { type: 'do', title: 'Check the catalogue sources', detail: 'Check the references before the next edition.', steps: ['Compare the source notes with the catalogue.', 'Record what should be corrected.'] }, { startable: true })
add('do-unserved', 'To do / no agent available', { type: 'do', title: 'Check the paper copy', detail: 'Check the growing window on the printed page.', steps: ['Read one printed field sheet.'] }, { startable: false })
const handover = { type: 'feature', state: 'queued', category: 'upkeep', title: 'Check the catalogue sources', detail: 'The source check was handed to an agent.', comment: 'Compare the growing windows with the source notes and correct any differences. Leave a note describing each correction.' }
add('handover-waiting', 'Handed over / waiting', handover, { starting: true, taken: false, run: { id: 21, state: 'waiting', text: 'Work resumes in about a minute.' } })
add('handover-taken', 'Handed over / taken', { ...handover, state: 'flight' }, { starting: true, taken: true, run: { id: 22, state: 'started', text: 'The agent is checking the source notes.' } })
add('handover-failed', 'Handed over / failed', handover, { starting: false, taken: false, run: { id: 23, state: 'failed', text: 'The source check could not start.', error: 'The source notes could not be opened.' } })
for (const [type, outcome] of [['approve', 'approved'], ['approve', 'sent back'], ['do', 'done'], ['decide', 'decided'], ['feature', 'done'], ['feature', 'withdrawn']]) {
  add(`done-${type}-${outcome.replaceAll(' ', '-')}`, `Done / ${type} / ${outcome}`, { type, state: 'done', outcome, title: type === 'feature' ? 'Add variety search' : 'Review the field sheet', detail: 'The revised field sheet puts the sowing window first.\n\nApproving publishes this edition.\n\nBackground: the previous edition placed the date at the end.', comment: outcome === 'sent back' ? 'Keep the quantity beside the variety name.' : outcome === 'decided' ? 'Use the folded sheet.' : 'The growing notes are clear.', resolved_at: '2026-06-14' }, { resolvedLabel: '14 Jun', ...(type === 'approve' ? { shot: 'wide' } : {}) })
}
add('done-run-failed', 'Done / approved, merge failed', { type: 'approve', state: 'done', outcome: 'approved', comment: 'Publish this edition.', resolved_at: '2026-06-14' }, { shot: 'wide', resolvedLabel: '14 Jun', run: { id: 12, state: 'failed', text: 'The merge did not finish.', note: 'No changes were published.', error: 'The computer could not open the project.' } })
for (const [name, held, counts] of [['project', false, { queued: 4, flight: 2, parked: 1 }], ['project-paused', true, { queued: 4, flight: 0, parked: 1 }], ['project-empty', false, { queued: 0, flight: 0, parked: 0 }]]) {
  fixtures[name] = { label: `Project / ${name.replace('project-', '')}`, project: name === 'project-empty' ? { ...project, stand: '', repos: [], source_url: '' } : project, context: { held, counts, projectIndex: 1, updatedLabel: '14 Jun' } }
}
