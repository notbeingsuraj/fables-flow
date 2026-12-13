import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { PrismaService } from '../../../prisma/prisma.service';
import type { JwtPayload } from '@fables-flow/types';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredPermissions?.length) return true;

    const { user } = context.switchToHttp().getRequest() as { user?: JwtPayload };
    if (!user?.orgId || !user.roleId) return false;

    // Role ownership is checked explicitly. RolePermission has no organizationId
    // column; its tenant boundary is the tenant-scoped parent Role.
    const role = await this.prisma.role.findFirst({
      where: { id: user.roleId, organizationId: user.orgId },
      select: { id: true },
    });
    if (!role) return false;

    const rolePermissions = await this.prisma.rolePermission.findMany({
      where: { roleId: role.id },
      select: { permissionKey: true },
    });

    const userPermissions = new Set(rolePermissions.map((permission) => permission.permissionKey));
    return requiredPermissions.every((permission) => userPermissions.has(permission));
  }
}
