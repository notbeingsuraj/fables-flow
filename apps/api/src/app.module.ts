import { Module, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { RolesModule } from './modules/roles/roles.module';
import { UsersModule } from './modules/users/users.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { RetailersModule } from './modules/retailers/retailers.module';
import { ProductsModule } from './modules/products/products.module';
import { WarehousesModule } from './modules/warehouses/warehouses.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { SalesOrdersModule } from './modules/sales-orders/sales-orders.module';
import { InvoicesModule } from './modules/invoices/invoices.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { TenantMiddleware } from './core/context/tenant.middleware';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    RolesModule,
    UsersModule,
    OrganizationsModule,
    AuditLogsModule,
    RetailersModule,
    ProductsModule,
    WarehousesModule,
    InventoryModule,
    SalesOrdersModule,
    InvoicesModule,
    PaymentsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantMiddleware).forRoutes('*');
  }
}
