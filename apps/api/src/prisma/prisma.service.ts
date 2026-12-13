import { Injectable, type OnModuleInit, type OnModuleDestroy, Logger } from '@nestjs/common';
import { PrismaClient } from '@fables-flow/database';
import { tenantStorage } from '../core/context/tenant.context';

// Inline minimal type for Prisma middleware params to avoid importing from the internal runtime path
interface PrismaMiddlewareParams {
  model?: string;
  action: string;
  args: {
    where?: Record<string, unknown>;
    data?: Record<string, unknown> | Record<string, unknown>[];
    create?: Record<string, unknown>;
  };
  dataPath: string[];
  runInTransaction: boolean;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super();
    // Using Prisma Client legacy middleware ($use) for tenant isolation.
    // $extends() returns a new object which breaks NestJS DI; $use mutates the client in place.

    // @ts-expect-error Prisma $use exists at runtime but is absent from some generated typings
    this.$use(
      async (
        params: PrismaMiddlewareParams,
        next: (p: PrismaMiddlewareParams) => Promise<unknown>,
      ) => {
        const store = tenantStorage.getStore();
        const tenantId = store?.organizationId;

        // Models that must be scoped to the current tenant
        const tenantEntities = [
          'OrganizationSetting',
          'User',
          'Role',
          'AuditLog',
          'Retailer',
          'Product',
          'Warehouse',
          'StockMovement',
          'SalesOrder',
          'SalesOrderLine',
          'StockReservation',
          'IdempotencyRecord',
          'Invoice',
          'InvoiceLine',
          'FinancialSequence',
          'PaymentReceipt',
          'ReceiptAllocation',
          'CreditNote',
          'CreditNoteLine',
        ];

        if (tenantId && params.model && tenantEntities.includes(params.model)) {
          const args = params.args;

          // ── READ OPS ──────────────────────────────────────────────────────────────
          if (
            params.action === 'findUnique' ||
            params.action === 'findFirst' ||
            params.action === 'findMany' ||
            params.action === 'count' ||
            params.action === 'update' ||
            params.action === 'updateMany' ||
            params.action === 'delete' ||
            params.action === 'deleteMany' ||
            params.action === 'upsert'
          ) {
            // Prisma supports additional non-unique filters alongside a unique key.
            // Preserve single-row update/delete semantics while enforcing tenant scope.
            args.where = {
              ...args.where,
              organizationId: tenantId,
            };
          }

          // ── CREATE OPS ────────────────────────────────────────────────────────────
          if (params.action === 'create') {
            const data = args.data as Record<string, unknown>;
            if (data) {
              data['organizationId'] = tenantId;
            }
          }

          if (params.action === 'upsert' && args.create) {
            args.create.organizationId = tenantId;
          }

          if (params.action === 'createMany') {
            if (Array.isArray(args.data)) {
              args.data = (args.data as Record<string, unknown>[]).map((item) => ({
                ...item,
                organizationId: tenantId,
              }));
            }
          }
        }

        return next(params);
      },
    );
  }

  async onModuleInit() {
    await this.$connect();
    this.logger.log('Connected to database');
  }

  async onModuleDestroy() {
    await this.$disconnect();
    this.logger.log('Disconnected from database');
  }
}
