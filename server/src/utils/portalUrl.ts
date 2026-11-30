import prisma from '../lib/prisma.js';

const DEFAULT_FRONTEND_URL = 'https://pypeerm.com';

/** Sign-in link for emails: the organization's dedicated login page if it has one, otherwise the general login page. */
export function buildPortalUrl(customLoginSlug?: string | null): string {
  const base = (process.env.FRONTEND_URL || DEFAULT_FRONTEND_URL).replace(/\/+$/, '');
  return customLoginSlug ? `${base}/login/${customLoginSlug}` : `${base}/login`;
}

export async function getOrgPortalUrl(organizationId?: string | null): Promise<string> {
  const org = organizationId
    ? await prisma.organization.findUnique({ where: { id: organizationId }, select: { customLoginSlug: true } })
    : null;
  return buildPortalUrl(org?.customLoginSlug);
}
