// Organizations whose staff may sign in through each other's login page. Every other organization page
// accepts only its own accounts.
const SHARED_LOGIN_GROUPS = [
  [
    '12d196f2-a642-4fce-94ad-22f458d5733e', // TIMS
    '9dd11a2f-c77a-420d-9afa-6ad62d9fc8f9', // Professional Skill Campus
  ],
];

const STUDENT_ROLES = ['student', 'center_student'];

/** May an account of `accountOrgId` sign in on the login page of `pageOrgId`? Students stay on their own page. */
export const canUseOrgLogin = (accountOrgId: string | null, pageOrgId: string, role: string) =>
  accountOrgId === pageOrgId ||
  (!STUDENT_ROLES.includes(role) &&
    SHARED_LOGIN_GROUPS.some((group) => group.includes(pageOrgId) && group.includes(accountOrgId || '')));
