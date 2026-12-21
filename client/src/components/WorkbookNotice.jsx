import { WorkbookIcon } from './Icons.jsx';

const NOTICES = {
  'not-linked': ['Sample numbers.', 'Your own numbers show here once your Profit System workbook is connected.'],
  empty: ['Sample numbers.', 'Your workbook is set up. Your own numbers show here once they are in it.'],
  outdated: ['Sample numbers.', 'Your workbook needs an update before this page can show your own numbers. Your CFO will take care of it.'],
  unreachable: ['Sample numbers.', 'Your workbook could not be reached just now. Try again in a minute.'],
  stale: ['These are your last saved numbers.', 'Your workbook could not be reached just now.'],
};

/** The banner above a workbook-backed screen when it is not showing live numbers. */
export function WorkbookNotice({ notice }) {
  const words = NOTICES[notice];
  if (!words) return null;
  return (
    <div className="mb-6 flex items-start gap-3 rounded-xl bg-cream px-4 py-3 text-[15px] text-navy ring-1 ring-inset ring-[#F3E3D0]">
      <WorkbookIcon className="mt-0.5 h-5 w-5 flex-none text-ember" />
      <p><b>{words[0]}</b> {words[1]}</p>
    </div>
  );
}

/** Shown while the numbers are being read from Excel. */
export function WorkbookLoading() {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-white p-6 text-slate shadow-card" role="status">
      <WorkbookIcon className="h-5 w-5 flex-none text-cobalt" />
      Reading your numbers from your workbook...
    </div>
  );
}

/** The line at the foot of the screen saying where the numbers came from. */
export function WorkbookSource({ isSample, readAt }) {
  const when = readAt
    ? `, read ${new Date(readAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
    : '';
  return (
    <p className="mb-2 mt-8 flex items-center gap-2 text-sm text-slate">
      <WorkbookIcon className="h-4 w-4" />
      {isSample ? 'Sample numbers' : `From your Profit System workbook${when}`}
    </p>
  );
}
