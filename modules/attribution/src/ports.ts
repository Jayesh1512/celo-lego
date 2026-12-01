import type { Network } from './network';

export interface TagDecoder {
  decode(net: Network, hash: string): Promise<{ codes: string[]; schemaId: number | null } | null>;
}
