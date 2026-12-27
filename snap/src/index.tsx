import type { OnRpcRequestHandler } from '@metamask/snaps-sdk';
import { Box, Heading, Text, Bold } from '@metamask/snaps-sdk/jsx';

type ConfirmPaymentParams = {
  recipient?: string;
  token?: string;
  amount?: string;
  chainId?: string;
};

/**
 * Handles JSON-RPC requests from dapps.
 * Method "confirm_payment" shows a confirmation dialog with the payment details
 * and resolves to { approved: boolean }.
 */
export const onRpcRequest: OnRpcRequestHandler = async ({ origin, request }) => {
  switch (request.method) {
    case 'confirm_payment': {
      const params = (request.params ?? {}) as ConfirmPaymentParams;
      const approved = await snap.request({
        method: 'snap_dialog',
        params: {
          type: 'confirmation',
          content: (
            <Box>
              <Heading>Confirm payment</Heading>
              <Text>
                <Bold>{origin}</Bold> wants to send a payment.
              </Text>
              <Text>
                <Bold>Amount:</Bold> {String(params.amount ?? '')}{' '}
                {String(params.token ?? '')}
              </Text>
              <Text>
                <Bold>Recipient:</Bold> {String(params.recipient ?? '')}
              </Text>
              <Text>
                <Bold>Chain ID:</Bold> {String(params.chainId ?? '')}
              </Text>
            </Box>
          ),
        },
      });

      return { approved: approved === true };
    }
    default:
      throw new Error(`Method not found: ${request.method}`);
  }
};
