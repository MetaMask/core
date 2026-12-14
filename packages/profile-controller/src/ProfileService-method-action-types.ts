/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { ProfileService } from './ProfileService.js';

/**
 * Fetches a profile by its identifier.
 *
 * @param profileId - The profile identifier to fetch.
 * @returns The profile data from the API.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response does not match the expected shape.
 */
export type ProfileServiceGetProfileAction = {
  type: `ProfileService:getProfile`;
  handler: ProfileService['getProfile'];
};

/**
 * Creates a new MetaMask profile.
 *
 * @param params - The profile creation parameters.
 * @returns The created profile data.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response do not match the expected shape.
 */
export type ProfileServiceCreateProfileAction = {
  type: `ProfileService:createProfile`;
  handler: ProfileService['createProfile'];
};

/**
 * Fully replaces an existing profile (PUT).
 *
 * @param profileId - The identifier of the profile to replace.
 * @param params - The replacement profile data.
 * @returns The updated profile data.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response do not match the expected shape.
 */
export type ProfileServiceReplaceProfileAction = {
  type: `ProfileService:replaceProfile`;
  handler: ProfileService['replaceProfile'];
};

/**
 * Partially updates an existing profile (PATCH).
 *
 * @param profileId - The identifier of the profile to update.
 * @param params - The fields to update.
 * @returns The updated profile data.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response do not match the expected shape.
 */
export type ProfileServiceUpdateProfileAction = {
  type: `ProfileService:updateProfile`;
  handler: ProfileService['updateProfile'];
};

/**
 * Deletes a profile by its identifier.
 *
 * @param profileId - The identifier of the profile to delete.
 * @returns The result of the mutation.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 */
export type ProfileServiceDeleteProfileAction = {
  type: `ProfileService:deleteProfile`;
  handler: ProfileService['deleteProfile'];
};

/**
 * Checks whether a username is available.
 *
 * @param username - The username to check.
 * @returns Availability details including validity and normalized form.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response does not match the expected shape.
 */
export type ProfileServiceCheckUsernameAvailabilityAction = {
  type: `ProfileService:checkUsernameAvailability`;
  handler: ProfileService['checkUsernameAvailability'];
};

/**
 * Checks whether a display name is valid.
 *
 * @param displayName - The display name to validate.
 * @returns An object with a `valid` boolean.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response does not match the expected shape.
 */
export type ProfileServiceCheckDisplayNameValidityAction = {
  type: `ProfileService:checkDisplayNameValidity`;
  handler: ProfileService['checkDisplayNameValidity'];
};

/**
 * Checks whether a bio is valid.
 *
 * @param bio - The bio to validate.
 * @returns An object with a `valid` boolean.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response does not match the expected shape.
 */
export type ProfileServiceCheckBioValidityAction = {
  type: `ProfileService:checkBioValidity`;
  handler: ProfileService['checkBioValidity'];
};

/**
 * Checks whether the authenticated profile has early access.
 * The profile is resolved server-side from the verified bearer token.
 *
 * @returns An object with a `hasAccess` boolean.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response does not match the expected shape.
 */
export type ProfileServiceCheckEarlyAccessAction = {
  type: `ProfileService:checkEarlyAccess`;
  handler: ProfileService['checkEarlyAccess'];
};

/**
 * Fetches the X OAuth PKCE authorization URL and its associated state parameter.
 * The profile is resolved server-side from the verified bearer token.
 *
 * @returns An object containing the authorization URL and the state token.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response does not match the expected shape.
 */
export type ProfileServiceGetXAuthUrlAction = {
  type: `ProfileService:getXAuthUrl`;
  handler: ProfileService['getXAuthUrl'];
};

/**
 * Completes the X OAuth PKCE flow and links the X account to the profile.
 * The profile is resolved server-side from the verified bearer token.
 *
 * @param params - The OAuth callback code and state from the X redirect.
 * @returns The linked X account data.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response does not match the expected shape.
 */
export type ProfileServiceConnectXAction = {
  type: `ProfileService:connectX`;
  handler: ProfileService['connectX'];
};

/**
 * Fetches the X account currently linked to the authenticated profile.
 * The profile is resolved server-side from the verified bearer token.
 *
 * @returns The linked X account data.
 * @throws {ProfileServiceError} If the API returns a non-2xx response.
 * @throws {StructError} If the response does not match the expected shape.
 */
export type ProfileServiceGetXAccountAction = {
  type: `ProfileService:getXAccount`;
  handler: ProfileService['getXAccount'];
};

/**
 * Disconnects the X account linked to the authenticated profile.
 * Identity is resolved server-side from the verified bearer token, so the
 * request targets the shared account endpoint rather than a profile-scoped
 * path.
 * A `404` response is treated as success (no X account is linked), making
 * the operation idempotent.
 *
 * @param profileId - The ID of the profile whose cached data should be
 * invalidated after the disconnection. The API resolves the linked X account
 * from the bearer token, not from this value.
 * @returns The result of the mutation.
 * @throws {ProfileServiceError} If the API returns a non-2xx response other than `404`.
 */
export type ProfileServiceDisconnectXAction = {
  type: `ProfileService:disconnectX`;
  handler: ProfileService['disconnectX'];
};

/**
 * Searches public profiles by fuzzy-matching usernames and display names.
 * Results are ranked by the API and returned 10 at a time; pass the returned
 * `next_cursor` back as `cursor` to fetch the next page. The API caps the
 * total depth per query, after which `next_cursor` is `null`.
 *
 * The search text is sent as typed; the API normalizes it. Responses are
 * cached for 30 seconds, matching the API's `Cache-Control` header.
 *
 * @param params - The search parameters.
 * @param params.query - The text to search for (2 to 50 characters after
 * normalization).
 * @param params.cursor - The `next_cursor` from the previous page, if any.
 * @returns A page of profile summaries and the cursor for the next page, or
 * `null` when there are no more results.
 * @throws {ProfileServiceError} If the API returns a non-2xx response (for
 * example `400` for an invalid query or cursor, or `429` when throttled).
 * @throws {StructError} If the response does not match the expected shape.
 */
export type ProfileServiceSearchProfilesAction = {
  type: `ProfileService:searchProfiles`;
  handler: ProfileService['searchProfiles'];
};

/**
 * Union of all ProfileService action types.
 */
export type ProfileServiceMethodActions =
  | ProfileServiceGetProfileAction
  | ProfileServiceCreateProfileAction
  | ProfileServiceReplaceProfileAction
  | ProfileServiceUpdateProfileAction
  | ProfileServiceDeleteProfileAction
  | ProfileServiceCheckUsernameAvailabilityAction
  | ProfileServiceCheckDisplayNameValidityAction
  | ProfileServiceCheckBioValidityAction
  | ProfileServiceCheckEarlyAccessAction
  | ProfileServiceGetXAuthUrlAction
  | ProfileServiceConnectXAction
  | ProfileServiceGetXAccountAction
  | ProfileServiceDisconnectXAction
  | ProfileServiceSearchProfilesAction;
