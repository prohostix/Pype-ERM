// "How to use this page" text, one entry per page. `needs` names a permission the page
// passes to <PageGuide can={...}>; the step is shown only when it is true.

export interface GuideStep {
  title: string;
  text: string;
  needs?: string;
  details?: string[]; // extra points shown in the written guide only; demo captions stay short
  // How the demo shows this step. `target` and `show` are data-tour names or "[...]" selectors.
  demo?: {
    target: string;
    // type the sample, click to open, open a dropdown menu, switch to a tab, or tick and untick
    action?: 'type' | 'open' | 'menu' | 'tab' | 'check';
    sample?: string;
    show?: string; // what to highlight once opened
    optional?: boolean; // skip the step when `show` is not on screen (the student has no such data)
    view?: string; // ask the page to display this view before looking for the target
  };
}

export interface PageGuideContent {
  title: string;
  purpose: string;
  steps: GuideStep[];
  notes?: { title: string; items: string[] }[]; // background shown after the steps
  restoreTab?: string; // tab to go back to when the demo ends
  restoreView?: string; // view to ask for when the demo ends
}

export const STUDENTS_GUIDE: PageGuideContent = {
  title: 'How to use Student Management',
  purpose: 'Find your students and check where each one stands.',
  steps: [
    { title: 'How many students you see', text: 'The badge shows how many students match your search and filters, out of all of yours.', demo: { target: 'student-count' } },
    { title: 'Find a student', text: 'Type a name, email or roll number in the search box.', details: ['The list narrows as you type.', 'Click the ✕ in the box to clear it.'], demo: { target: 'student-search', action: 'type', sample: 'an' } },
    { title: 'Filter by status', text: 'Use the tabs, such as Active, Doc Review, Provisional, Pending and Completed. All Students shows everyone again.', details: ['Active: currently studying.', 'Doc Review: documents are being checked.', 'Provisional: enrolled with only the basic details so far.', 'Pending: waiting to be verified.', 'Completed: finished the course.', 'The number on each tab shows how many students are in it.'], demo: { target: 'student-tabs' } },
    { title: 'Narrow the list further', text: 'Open Filters to choose a university, program, branch, session, date and more. Clear all removes your filters.', details: ['You can also filter by student state, specialisation, gender, sales user, fees and a date range.', 'Where a list lets you pick several options, tick them and press Apply.', 'Use Sort in the same window to order by name, admission date, enrollment number, branch or overdue fees.', 'The number on the Filters button shows how many filters are on.'], demo: { target: 'student-filters', action: 'open', show: 'student-filters-panel' } },
    { title: 'Read a student’s row', text: 'Each row shows the name, status, enrollment number and course, then contact, university, branch, date and sales user.', details: ['Click the email or phone to contact the student.', 'A small clock on the photo marks a previous student.'], demo: { target: 'student-row' } },
    { title: 'See a student’s details', text: 'Click the eye icon on a student to open their profile.', details: ['Use the back button on the profile to return to the list.'], demo: { target: 'student-view' } },
    { title: 'Check enrollment history', text: 'Open the ⋯ menu on a student and choose Enrollment history.', details: ['Shows the student’s enrollment records and the status timeline of each.', 'Use it to see how far an admission has moved.'], demo: { target: 'student-more', action: 'menu', show: '[role="menu"]' } },
    { title: 'Check the payment schedule', text: 'Open the ⋯ menu on a student and choose Payment schedule.', needs: 'schedule', details: ['Shows the student’s installments and their due dates.', 'The same window has options to add an installment and to mark one as paid.'], demo: { target: 'student-more', action: 'menu', show: '[role="menu"]' } },
    { title: 'Add a student', text: 'Click Add Student and complete the form.', needs: 'create', details: ['The form has six steps: Verify Student, Admission Info, Personal Details, Family Info, Documents and Payment Receipt.', 'Keep the student’s documents and payment receipt ready before you start.', 'The form has its own How to use button and demo.'], demo: { target: 'student-add' } },
    { title: 'Edit a student', text: 'Click the pencil icon on a student, change the details and save.', needs: 'edit', details: ['The same form opens, filled with the student’s current details.'], demo: { target: 'student-edit' } },
    { title: 'Manage login details', text: 'Open the ⋯ menu on a student and choose Login credentials.', needs: 'login', details: ['Shows the student’s username (their email).', 'You can enter a new password for them.'], demo: { target: 'student-more', action: 'menu', show: '[role="menu"]' } },
    { title: 'Message a student', text: 'Open the ⋯ menu and choose Send notification or WhatsApp message.', needs: 'send', details: ['Notification: choose a category, then write a title and message or pick a template.', 'WhatsApp: pick a template or write your own message.'], demo: { target: 'student-more', action: 'menu', show: '[role="menu"]' } },
    { title: 'Add many students at once', text: 'Click Bulk Import and upload your file.', needs: 'import', details: ['Choose the target university first.', 'Upload an .xlsx, .xls or .csv file, or paste CSV data.', 'Use the template offered in the window so the columns are in the right order.'], demo: { target: 'student-import' } },
    { title: 'Download the list', text: 'Click Export Excel. If you have ticked some students, only those are downloaded.', needs: 'download', details: ['Your search and filters apply to the download.', 'Tick students in the list to download only those.'], demo: { target: 'student-export' } },
    { title: 'Build a custom report', text: 'Click Build Report and choose the columns you want.', needs: 'report', details: ['Only the columns you choose appear in the report.'], demo: { target: 'student-report' } },
    { title: 'Delete a student', text: 'Open the ⋯ menu and choose Delete student.', needs: 'delete', details: ['You are asked to confirm first.', 'For some roles, deleting sends a request that must be approved before the student is removed.'], demo: { target: 'student-more', action: 'menu', show: '[role="menu"]' } },
    { title: 'Select several students', text: 'Tick the box on a student, or the one in the header to select the whole page.', needs: 'select', demo: { target: 'student-check' } },
    { title: 'Act on the selected students', text: 'A bar appears with Change Course, Add Fee, Set Filter, Export Excel and a button to clear the selection.', needs: 'select', demo: { target: 'student-check', action: 'check', show: 'student-bulk', optional: true } },
    { title: 'Move between pages', text: 'Below the list, use the page numbers and arrows to see more students.', demo: { target: 'student-pages' } },
    { title: 'Change how many rows show', text: 'Choose 10, 20, 50 or 100 students per page.', demo: { target: 'student-rows' } },
  ],
  notes: [
    {
      title: 'Good to know',
      items: [
        'Your search and filters are remembered on this device. If students seem to be missing, press Clear all.',
        'The list shows 10 students per page. Change Rows below the list to show up to 100.',
        'You only see the students and actions your access allows.',
      ],
    },
  ],
};

const tab = (name: string) => ({ target: `tab-${name}`, action: 'tab' as const, show: `panel-${name}` });
const part = (name: string, show: string) => ({ target: `tab-${name}`, action: 'tab' as const, show, optional: true });

export const STUDENT_PROFILE_GUIDE: PageGuideContent = {
  title: 'How to use the student profile',
  purpose: 'Everything about one student, grouped into sections.',
  restoreTab: 'tab-personal',
  steps: [
    { title: 'Go back to the list', text: 'The arrow returns you to Student Management.', demo: { target: 'profile-back' } },
    { title: 'Who this is', text: 'Photo, name, enrollment number, admission number, course and current status.', demo: { target: 'profile-identity' } },
    { title: 'Contact details', text: 'Email, phone and address. Click the email or phone to contact the student.', demo: { target: 'profile-group-Contact' } },
    { title: 'University and branch', text: 'Where the student studies and which branch looks after them.', demo: { target: 'profile-group-Academic' } },
    { title: 'Admission', text: 'The admission date and session.', demo: { target: 'profile-group-Admission' } },
    { title: 'The sections', text: 'Use these tabs to move between the parts of the profile.', demo: { target: 'profile-tabs' } },
    { title: 'Personal', text: 'Personal, family and extra contact details of the student.', demo: tab('personal') },
    { title: 'Custom filters', text: 'Labels your organisation uses for students, with a history of changes. If you are allowed, pick a value to change it and add a note.', demo: part('personal', 'profile-custom-filters') },
    { title: 'Identity', text: 'Date of birth, gender, marital status, category, religion or caste and employment status.', demo: part('personal', 'profile-section-Identity') },
    { title: 'Family', text: 'Parents’ names and phone numbers, guardian and family phone.', demo: part('personal', 'profile-section-Family') },
    { title: 'More contact details', text: 'Alternate phone, pin code and full address.', demo: part('personal', 'profile-section-Contact') },
    { title: 'Enrollments', text: 'Every course the student has joined, including upgrades.', demo: tab('enrollments') },
    { title: 'One enrollment', text: 'Course, university, session, enrollment number, applied date and current stage, with centre, payment plan and initial fee.', details: ['Badges mark the latest, completed, upgraded or dropped enrollment.', 'Operations remarks appear here when there are any.'], demo: part('enrollments', 'profile-enrollment') },
    { title: 'Semester progress', text: 'Result, re-registration and exam registration for each semester, with any uploaded proofs.', demo: part('enrollments', 'profile-terms') },
    { title: 'Mark a dropout', text: 'Records that the student has left this course, with a reason and date.', needs: 'dropout', demo: part('enrollments', 'profile-dropout') },
    { title: 'Documents', text: 'Files uploaded for the student. View opens a file in a new tab.', demo: tab('documents') },
    { title: 'Fees', text: 'What the student owes and has paid.', demo: tab('fees') },
    { title: 'Fee totals', text: 'Total fee, amount paid, balance and number of installments.', demo: part('fees', 'profile-fee-totals') },
    { title: 'Installments', text: 'Each installment with its due date, amount, amount paid and status.', demo: part('fees', 'profile-installments') },
    { title: 'Payments received', text: 'Each payment with its date, invoice, mode, reference and amount.', demo: part('fees', 'profile-payments') },
    { title: 'University', text: 'University, course, session, branch, admission date and when they were enrolled.', demo: tab('university') },
    { title: 'Portal access', text: 'The student’s portal link, login email and password, with an option to generate a new password.', needs: 'portal', demo: tab('portal') },
    { title: 'Progress', text: 'Track fee collection, re-registration, exam registration and results for each enrollment.', needs: 'portal', demo: tab('progress') },
    { title: 'Messages', text: 'Emails, SMS and WhatsApp messages sent to this student, with who sent them and whether they failed.', demo: tab('communication') },
    { title: 'Remarks', text: 'Internal notes about the student, which the student cannot see. Type a note and press Add remark.', details: ['You can delete your own remarks.', 'Remarks recorded on enrollments are listed too.'], demo: tab('remarks') },
  ],
};

const at = (view: string, target = `form-${view}`) => ({ view: `form-${view}`, target });
const field = (view: string, target: string) => ({ ...at(view, target), optional: true });

export const ADD_STUDENT_GUIDE: PageGuideContent = {
  title: 'How to add a student',
  purpose: 'The form has six steps. Fields marked * are required.',
  restoreView: 'form-restore',
  steps: [
    { title: 'The six steps', text: 'The bar shows where you are. Finished steps get a tick.', demo: { target: 'form-steps' } },
    { title: '1. Verify the student', text: 'First check whether this student already exists, using their phone and email.', demo: at('verify') },
    { title: 'Phone number', text: 'Enter the phone number first. If the student exists, their details are filled in for you.', demo: field('verify', 'form-phone') },
    { title: 'Email address', text: 'Enter their email. It is checked the same way and becomes their login email.', demo: field('verify', 'form-email') },
    { title: 'Full name', text: 'Type the name exactly as on their ID documents.', details: ['A student with an admission already in progress cannot be enrolled again.'], demo: field('verify', 'form-name') },
    { title: '2. Admission information', text: 'Choose what the student is joining.', demo: at('admission') },
    { title: 'Previous student', text: 'Tick this only for a student admitted before this system was set up.', needs: 'previous', demo: field('admission', 'form-previous') },
    { title: 'University', text: 'Choose the university first. The program list depends on it.', demo: field('admission', 'form-university') },
    { title: 'Program', text: 'Choose the course. Some courses then ask for a specialisation, payment plan, initial fee amount and payment date.', demo: field('admission', 'form-program') },
    { title: 'Session', text: 'Pick the admission session if there is one.', demo: field('admission', 'form-session') },
    { title: 'Enrollment number', text: 'Optional. Leave it empty if the university has not given one yet.', demo: field('admission', 'form-enrollment-no') },
    { title: 'Admission date', text: 'The date the student was admitted.', demo: field('admission', 'form-admission-date') },
    { title: '3. Personal details', text: 'Name, email, phone, date of birth, address, pin code and other personal information.', demo: at('personal') },
    { title: 'Student photo', text: 'Upload a clear photo. The line below the label says whether it is required.', demo: field('personal', 'form-photo') },
    { title: '4. Family information', text: 'Parents’ names and phone numbers.', demo: at('family') },
    { title: '5. Documents', text: 'Upload each document listed for the chosen course.', details: ['Required documents must all be uploaded before the student can be saved.', 'Images, PDF and Word files are accepted.'], demo: at('documents') },
    { title: '6. Payment receipt', text: 'Attach proof of the fee payment. Finance verifies it.', demo: at('receipt') },
    { title: 'Upload the receipt', text: 'Choose an image or PDF of the receipt.', demo: field('receipt', 'form-receipt-upload') },
    { title: 'Back, Next and Save', text: 'Next moves forward and Back returns. On the last step, Save Student submits the form.', demo: { view: 'form-verify', target: 'form-next' } },
  ],
};

const onPage = (target: string) => ({ view: 'invite-close', target, optional: true });
const inDialog = (step: string, target = `invite-${step}`) => ({ view: `invite-${step}`, target });

export const INVITE_LINKS_GUIDE: PageGuideContent = {
  title: 'How to use Invite Links',
  purpose: 'Make a link that a student opens to fill in their own application, and follow what happens to each link.',
  restoreView: 'invite-close',
  steps: [
    { title: 'Choose the sales employee', text: 'Pick who the admission is for. Targets, incentives and reports count for this person.', needs: 'pickEmployee', demo: onPage('invite-employee') },
    { title: 'Generate a new invite', text: 'Generate Invite opens a short window where you choose what the link is for.', needs: 'create', demo: onPage('invite-generate') },
    { title: 'The Generate Invite window', text: 'The bar shows how far you are. The number of steps depends on what you choose and how your organisation set up invite links.', needs: 'universityStep', demo: inDialog('universities', 'invite-dialog') },
    { title: 'Choose universities', text: 'Tick one or more universities the student may apply to, then press Next.', needs: 'universityStep', demo: inDialog('universities') },
    { title: 'Choose programs', text: 'Tick the courses the link should offer. They are grouped by university.', needs: 'programStep', details: ['If a chosen program has specialisations, the next step asks you to tick them.'], demo: inDialog('programs') },
    { title: 'Choose sessions', text: 'Tick the admission sessions, each shown with its dates and status.', needs: 'sessionStep', details: ['This step appears only when there are sessions to choose from.'], demo: inDialog('sessions') },
    { title: 'Next, Back and Cancel', text: 'Next moves forward and Back returns. The last step creates the link and copies it for you. Cancel closes without creating anything.', needs: 'universityStep', demo: inDialog('universities', 'invite-footer') },
    { title: 'Link totals', text: 'How many links there are in total, and how many are pending, used or expired.', details: ['Pending: not used yet and still valid.', 'Used: a student has applied with it.', 'Expired: past its expiry date.'], demo: onPage('invite-summary') },
    { title: 'Your other links', text: 'Tick this to also show links you made for other employees.', needs: 'fixedEmployee', demo: onPage('invite-all-employees') },
    { title: 'Filter by status', text: 'Show all links, or only pending, used or expired ones.', demo: onPage('invite-filters') },
    { title: 'No links yet', text: 'Until you make your first link, this area is empty. Generate Invite is here too.', demo: onPage('invite-empty') },
    { title: 'One invite link', text: 'Each card is one link, with its details and actions.', demo: onPage('invite-card') },
    { title: 'Status and expiry', text: 'Whether the link is pending, used or expired, and the date it expires.', demo: onPage('invite-status') },
    { title: 'Link code', text: 'The start of the link’s unique code, to tell links apart.', demo: onPage('invite-token') },
    { title: 'What the link offers', text: 'The universities, programs and sessions chosen for this link.', demo: onPage('invite-tags') },
    { title: 'Copy the link', text: 'Copy link puts the full address on your clipboard. Send it to the student by WhatsApp, email or any other way.', demo: onPage('invite-copy') },
    { title: 'Fill the application yourself', text: 'Opens the application form in a new tab so you can fill it for the student.', needs: 'entry', demo: onPage('invite-fill') },
    { title: 'Regenerate a link', text: 'For a used or expired link, Regenerate makes a fresh one and copies it.', needs: 'edit', demo: onPage('invite-regenerate') },
    { title: 'Refresh the list', text: 'Reload to see the latest status of your links.', demo: onPage('invite-refresh') },
  ],
};

const part2 = (target: string) => ({ target, optional: true });
const example = (target: string) => ({ view: 'provisional-example', target, optional: true });

export const PROVISIONAL_GUIDE: PageGuideContent = {
  title: 'How to use Provisional Enrollment',
  purpose: 'Enroll a student with only the basic details and a payment receipt. Finance verifies the receipt, and the full details are completed later.',
  restoreView: 'provisional-restore',
  steps: [
    { title: 'Choose the sales employee', text: 'Pick who the admission is for. Targets, incentives and reports count for this person.', needs: 'pickEmployee', demo: part2('prov-employee') },
    { title: 'Academic details', text: 'First choose what the student is joining.', demo: part2('prov-academic') },
    { title: 'University', text: 'Choose a university to narrow the program list, or keep All Universities.', details: ['Changing the university clears the program and session you chose.'], demo: part2('prov-university') },
    { title: 'Program', text: 'Choose the course. If you pick it first, its university is filled in for you.', demo: part2('prov-program') },
    { title: 'Specialisation', text: 'Shown only when the program has specialisations, and then you must choose one.', demo: example('prov-specialisation') },
    { title: 'Admission session', text: 'Optional. The list shows active sessions of the chosen university.', demo: example('prov-session') },
    { title: 'Admission date', text: 'The date the student was admitted. Today is filled in; change it if the admission was on another day.', demo: part2('prov-date') },
    { title: 'Enrollment number', text: 'Optional. Enter it if one has already been assigned. A number another student has is not accepted.', demo: part2('prov-enrollno') },
    { title: 'Student details', text: 'Only a few details are needed now.', demo: part2('prov-student') },
    { title: 'Full name', text: 'The student’s name as on their ID documents.', demo: part2('prov-name') },
    { title: 'Email', text: 'The student’s email address. It must be correct.', demo: part2('prov-email') },
    { title: 'Phone number', text: 'The student’s phone number, with country code.', demo: part2('prov-phone') },
    { title: 'Initial payment amount', text: 'Enter the amount the student has paid now.', demo: part2('prov-payment') },
    { title: 'Use the registration fee', text: 'One click fills the amount with the program’s registration fee. Shown when the program has one.', demo: example('prov-regfee') },
    { title: 'Program fee structure', text: 'Shows the fees of the chosen program and how it is billed.', details: ['Before you choose a program, this box is empty.'], demo: example('prov-fees') },
    { title: 'Fee parts', text: 'Registration, tuition and exam fees. Any additional charges are listed below them.', demo: example('prov-fee-parts') },
    { title: 'Total program fee', text: 'Everything the course costs in this fee structure.', demo: example('prov-fee-total') },
    { title: 'Payment receipt', text: 'Click to upload a JPG, PNG or PDF of the receipt, up to 2 MB.', details: ['Large images are compressed automatically. A PDF must already be under 2 MB.', 'After choosing a file you see its name, size and a preview for images.', 'Change file picks another one, and Remove clears it.'], demo: part2('prov-receipt') },
    { title: 'Submit to Finance', text: 'Sends the enrollment and receipt to Finance for verification, then clears the form.', needs: 'create', details: ['Name, email, phone, program, admission date, amount and receipt are all required.', 'Follow its progress in the admission pipeline. Once Finance verifies it, complete the remaining details.'], demo: part2('prov-submit') },
  ],
};

const here = (target: string) => ({ view: 'pipe-close', target, optional: true });

export const PIPELINE_GUIDE: PageGuideContent = {
  title: 'How to use the Admission Pipeline',
  purpose: 'Follow every application from submission to admission, and fix the ones that come back to you.',
  restoreView: 'pipe-close',
  steps: [
    { title: 'Totals', text: 'How many applications there are, and how many are in progress, enrolled or rejected.', demo: here('pipe-totals') },
    { title: 'Stages', text: 'Each button is a stage with its count. Click one to show only that stage, and click it again to show all.', details: ['Upgrade Check: Operations is checking an upgrade.', 'Admin Review: waiting for Sales Admin approval.', 'To Verify: waiting for you to check and send on.', 'Prov. Pending, Verified and Rejected: where a provisional enrollment’s receipt stands with Finance.', 'Ops Review: Operations is checking documents.', 'Finance: Finance is checking the payment.', 'Enrolled: admission complete.', 'Rejected: sent back by a reviewer.'], demo: here('pipe-stages') },
    { title: 'Search', text: 'Find an application by the student’s name, email or program.', demo: here('pipe-search') },
    { title: 'Filter by status', text: 'Show only applications with the status you pick.', demo: here('pipe-status') },
    { title: 'Filter by sales user', text: 'Show applications of one sales user, or all of them.', needs: 'salesFilter', demo: here('pipe-sales') },
    { title: 'No applications', text: 'When nothing matches, or no one has applied yet, this message shows.', demo: here('pipe-empty') },
    { title: 'An application', text: 'Each card is one application.', demo: here('pipe-card') },
    { title: 'Status and number', text: 'The current status, whether it is a program upgrade, and the enrollment number once there is one.', demo: here('pipe-badge') },
    { title: 'Student details', text: 'Email, phone, program and the date applied.', demo: here('pipe-details') },
    { title: 'Action required', text: 'Lists a rejected photo or documents that need to be uploaded again.', demo: here('pipe-required') },
    { title: 'Contact the student', text: 'WhatsApp, email or call the student directly.', demo: here('pipe-contact') },
    { title: 'Verify, complete or resubmit', text: 'The button depends on the status: Verify & Submit to Ops, Complete Enrollment, or re-upload rejected documents and resubmit.', needs: 'edit', demo: here('pipe-act-verify') },
    { title: 'Re-request after Sales Admin rejection', text: 'Opens the full form so you can correct it and send it again.', needs: 'edit', demo: here('pipe-act-resubmit') },
    { title: 'Re-upload a payment receipt', text: 'Shown when Finance rejects the payment.', needs: 'edit', demo: here('pipe-act-receipt') },
    { title: 'The receipt window', text: 'Shows why Finance rejected it. Upload a new receipt, correct the amount if asked, then press Submit to Finance.', needs: 'edit', details: ['Only the receipt can be changed, plus the amount for a provisional enrollment. Everything else is locked.'], demo: { view: 'pipe-receipt', target: 'pipe-receipt-window', optional: true } },
    { title: 'Who has it now', text: 'A line telling you who the application is waiting for, or why it was rejected.', demo: here('pipe-handler') },
    { title: 'Open the timeline', text: 'The arrow opens or closes the application’s history.', demo: here('pipe-expand') },
    { title: 'Application timeline', text: 'Every change of status, who made it, when, and any notes or reasons.', demo: { view: 'pipe-timeline', target: 'pipe-timeline', optional: true } },
    { title: 'More pages', text: 'Ten applications show at a time. Use Previous and Next to see more.', demo: here('pipe-pages') },
    { title: 'Refresh', text: 'Reload to see the latest statuses.', demo: here('pipe-refresh') },
    { title: 'Direct Enroll Student', text: 'Opens the full enrollment form. The form has its own How to use button and demo.', demo: here('pipe-direct') },
  ],
};
