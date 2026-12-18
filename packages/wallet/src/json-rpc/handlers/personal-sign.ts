import type { MethodHandler } from '@metamask/json-rpc-engine/v2';
import { rpcErrors } from '@metamask/rpc-errors';
import type { SignatureControllerNewUnsignedPersonalMessageAction } from '@metamask/signature-controller';
import type { Json } from '@metamask/utils';
import { isHexAddress } from '@metamask/utils';

import type { DefaultApiMiddlewareContext } from '../types.js';
import {
  getRequestScope,
  validateAndNormalizePermittedAccount,
} from './utils.js';
import type {
  GetRequestScopeActions,
  ValidateAndNormalizePermittedAccountActions,
} from './utils.js';

export type PersonalSignActions =
  | SignatureControllerNewUnsignedPersonalMessageAction
  | ValidateAndNormalizePermittedAccountActions
  | GetRequestScopeActions;

export type PersonalSignHandler = MethodHandler<
  never,
  PersonalSignActions,
  Json[],
  string,
  DefaultApiMiddlewareContext
>;

export const personalSignHandler = {
  actionNames: [
    'SignatureController:newUnsignedPersonalMessage',
    'PermissionController:getCaveat',
    'NetworkController:getNetworkClientById',
  ],
  implementation: async ({ request, context, messenger }): Promise<string> => {
    const { params } = request;
    if (!Array.isArray(params) || params.length < 2) {
      throw rpcErrors.invalidInput();
    }

    const [firstParam, secondParam, extraParams] = params;
    if (typeof firstParam !== 'string' || typeof secondParam !== 'string') {
      throw rpcErrors.invalidParams();
    }

    // The parameter order was initially incorrect. Gracefully recover when the
    // first param is clearly an address and the second is clearly not.
    const [rawAddress, data] =
      isHexAddress(firstParam) && !isHexAddress(secondParam)
        ? [firstParam, secondParam]
        : [secondParam, firstParam];

    const from = validateAndNormalizePermittedAccount({
      messenger,
      origin: context.assertGet('origin'),
      scope: getRequestScope({ messenger, context }),
      address: rawAddress,
    });

    return await messenger.call(
      'SignatureController:newUnsignedPersonalMessage',
      {
        ...(extraParams && typeof extraParams === 'object'
          ? (extraParams as Record<string, Json>)
          : {}),
        from,
        data,
      },
      {
        id: request.id ?? undefined,
        method: request.method,
        params: [firstParam, secondParam],
        origin: context.get('origin'),
        networkClientId: context.get('networkClientId'),
      },
    );
  },
} satisfies PersonalSignHandler;
