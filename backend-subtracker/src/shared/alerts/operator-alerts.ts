// Nest token of the operator alert channel, so code in shared/ can mail the operator without
// importing mail/ (MailModule provides it over MailService.notifyOperator).
export const OPERATOR_ALERTS = Symbol('OPERATOR_ALERTS');

// Plain text only: the channel turns it into the HTML part and escapes it.
export interface OperatorAlert {
  subject: string;
  text: string;
}

export interface OperatorAlerts {
  // Resolves to whether the mail server accepted the alert; never rejects.
  notify(alert: OperatorAlert): Promise<boolean>;
}
