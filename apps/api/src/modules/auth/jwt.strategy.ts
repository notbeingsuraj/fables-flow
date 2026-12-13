import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { JwtPayload } from '@fables-flow/types';
import { PrismaService } from '../../prisma/prisma.service';
import { getJwtSecret } from '../../core/security/jwt-secret';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(),
    });
  }

  async validate(payload: JwtPayload) {
    if (payload.type !== 'access') {
      throw new UnauthorizedException('Invalid token type');
    }

    const user = await this.prisma.user.findFirst({
      where: {
        id: payload.sub,
        organizationId: payload.orgId,
        deletedAt: null,
      },
      include: { organization: true },
    });

    if (!user || user.organization.status !== 'ACTIVE') {
      throw new UnauthorizedException('User not found or organization inactive');
    }

    if (user.lockedAt) {
      throw new UnauthorizedException('Account is locked');
    }

    return payload;
  }
}
