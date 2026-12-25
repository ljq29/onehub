export interface CopyTokenOption {
  id: string;
  name: string;
  kind: 'user' | 'system';
  maskedPrefix: string;
  scopeLabel: string;
  scopeLevel: 'server' | 'group' | 'all';
  expiryLabel: string;
}
