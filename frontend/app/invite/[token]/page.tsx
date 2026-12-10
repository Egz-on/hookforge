import { InviteScreen } from "./invite-screen";

/**
 * The emailed link's landing. The dynamic segment IS a credential — the raw
 * accept token, which exists otherwise only in the invite email and the
 * backend's hash column — so this file's one real job is restraint: the token
 * goes into the client screen as a prop and *nowhere else*. No
 * `generateMetadata` deriving a title from it, no data attribute, no visible
 * echo — the layout's static "Invitation" title serves precisely because it
 * says nothing. (The address bar keeps the token; that is inherent to a
 * link-carried credential, and the one place it is allowed to stay.)
 *
 * There is no preview call because the contract has none: the page renders the
 * form immediately, and invalid/expired are learned from the accept attempt.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  return <InviteScreen token={token} />;
}
