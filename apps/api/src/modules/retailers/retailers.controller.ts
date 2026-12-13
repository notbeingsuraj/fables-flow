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
  createRetailerSchema,
  paginationQuerySchema,
  updateRetailerSchema,
} from '@fables-flow/validation';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RetailersService } from './retailers.service';

@ApiTags('Retailers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions('retailers.manage')
@Controller('retailers')
export class RetailersController {
  constructor(private readonly retailersService: RetailersService) {}

  @Get()
  @ApiOperation({ summary: 'List retailers in the current organization' })
  findAll(
    @CurrentUser('orgId') organizationId: string,
    @Query() query: Record<string, string>,
  ): Promise<unknown> {
    return this.retailersService.findAll(organizationId, paginationQuerySchema.parse(query));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a retailer in the current organization' })
  findOne(
    @CurrentUser('orgId') organizationId: string,
    @Param('id') id: string,
  ): Promise<unknown> {
    return this.retailersService.findOne(organizationId, id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a retailer' })
  create(
    @CurrentUser('orgId') organizationId: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.retailersService.create(organizationId, createRetailerSchema.parse(body));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a retailer' })
  update(
    @CurrentUser('orgId') organizationId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.retailersService.update(organizationId, id, updateRetailerSchema.parse(body));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Archive a retailer without deleting transaction history' })
  remove(
    @CurrentUser('orgId') organizationId: string,
    @Param('id') id: string,
  ) {
    return this.retailersService.remove(organizationId, id);
  }
}
