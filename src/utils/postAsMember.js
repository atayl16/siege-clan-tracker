import { supabase } from "../supabaseClient";

/**
 * POST to one of the site's own functions as the signed-in member, and return
 * one field of its JSON answer.
 *
 * @param {string} name - the function, e.g. "user-favorite"
 * @param {object} body
 * @param {string} field - what a successful answer holds, e.g. "favorite"; may be null
 * @param {string} failed - what to say when it fails without a reason, with
 *   no full stop, e.g. "Could not save your favorite"
 * @throws {Error} whose message can be shown
 */
export async function postAsMember(name, body, field, failed) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error("Your session has expired. Sign in again.");

  let response;
  try {
    response = await fetch(`/.netlify/functions/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(`${failed}. Check your connection and try again.`);
  }
  const answer = await response.json().catch(() => null);
  if (!response.ok || answer?.[field] === undefined) throw new Error(answer?.error || `${failed}. Try again later.`);
  return answer[field];
}
