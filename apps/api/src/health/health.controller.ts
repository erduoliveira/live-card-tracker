import { Controller, Get, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaClient } from '@prisma/client';
import type { Response } from 'express';
import { checkDeep, checkShallow, statusCodeFor } from './health';

const STARTED_AT = Date.now();

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaClient) {}

  @Get()
  @ApiOperation({
    summary: 'Is the process responding?',
    description:
      "Deliberately does not touch the database. Fly polls this every 15s, and a " +
      'query here would keep the database awake around the clock. Use /health/deep ' +
      'to check the database.',
  })
  check(): ReturnType<typeof checkShallow> {
    return checkShallow({
      uptimeSeconds: () => (Date.now() - STARTED_AT) / 1000,
      version: process.env['APP_VERSION'] ?? 'dev',
    });
  }

  @Get('deep')
  @ApiOperation({
    summary: 'Is the database reachable too?',
    description: 'For diagnostics. Returns 503 when the database does not answer.',
  })
  async deep(@Res() res: Response): Promise<void> {
    const report = await checkDeep({
      pingDatabase: () => this.prisma.$queryRaw`SELECT 1`,
      uptimeSeconds: () => (Date.now() - STARTED_AT) / 1000,
      version: process.env['APP_VERSION'] ?? 'dev',
    });

    res.status(statusCodeFor(report)).json(report);
  }
}
