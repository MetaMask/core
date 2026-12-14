import type { AccountTreeController } from '@metamask/account-tree-controller';

export type AccountTreeControllerInstanceOptions = NonNullable<
  ConstructorParameters<typeof AccountTreeController>[0]['config']
>;
