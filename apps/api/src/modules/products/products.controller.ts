import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createProductSchema,
  paginationQuerySchema,
  updateProductSchema,
} from '@fables-flow/validation';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { ProductsService } from './products.service';

@ApiTags('Products')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions('products.manage')
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @ApiOperation({ summary: 'List products in the current organization' })
  findAll(@CurrentUser('orgId') organizationId: string, @Query() query: Record<string, string>): Promise<unknown> {
    return this.productsService.findAll(organizationId, paginationQuerySchema.parse(query));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a product in the current organization' })
  findOne(@CurrentUser('orgId') organizationId: string, @Param('id') id: string): Promise<unknown> {
    return this.productsService.findOne(organizationId, id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a product' })
  create(@CurrentUser('orgId') organizationId: string, @Body() body: unknown): Promise<unknown> {
    return this.productsService.create(organizationId, createProductSchema.parse(body));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a product' })
  update(
    @CurrentUser('orgId') organizationId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.productsService.update(organizationId, id, updateProductSchema.parse(body));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Archive a product without deleting stock history' })
  remove(@CurrentUser('orgId') organizationId: string, @Param('id') id: string) {
    return this.productsService.remove(organizationId, id);
  }
}
