import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { AuthGuard, CurrentUser } from '../auth/auth.guard';
import { PlaidItemsService } from './plaid-items.service';

export class CreateLinkTokenDto {
  @IsOptional()
  @IsIn(['web', 'ios', 'android'])
  platform?: 'web' | 'ios' | 'android';

  /** Present when reconnecting an existing item (update mode). */
  @IsOptional()
  @IsString()
  itemId?: string;
}

export class ExchangePublicTokenDto {
  @IsString()
  @MinLength(1)
  publicToken!: string;

  /** Comes from `metadata.institution.institution_id` in onSuccess. */
  @IsOptional()
  @IsString()
  institutionId?: string;

  /** Comes from `metadata.link_session_id`. Plaid support asks for it. */
  @IsOptional()
  @IsString()
  linkSessionId?: string;
}

@ApiTags('plaid')
@Controller('plaid')
@UseGuards(AuthGuard)
export class PlaidController {
  constructor(private readonly items: PlaidItemsService) {}

  @Post('link-token')
  @ApiOperation({
    summary: 'Creates a link_token for the app to open Plaid Link',
    description:
      'Without itemId, starts a new connection. With itemId, uses update mode ' +
      'to reconnect an item that entered ITEM_LOGIN_REQUIRED.',
  })
  async createLinkToken(@CurrentUser() userId: string, @Body() body: CreateLinkTokenDto) {
    return this.items.createLinkToken(userId, {
      platform: body.platform ?? null,
      itemId: body.itemId ?? null,
    });
  }

  @Post('exchange')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Exchanges the public_token for an access_token and imports cards',
    description:
      'Called from Link onSuccess. The public_token is not persisted — it is ' +
      'valid for 30 minutes and only used for this exchange.',
  })
  async exchange(@CurrentUser() userId: string, @Body() body: ExchangePublicTokenDto) {
    return this.items.exchangePublicToken(userId, body.publicToken, {
      institutionId: body.institutionId ?? null,
      linkSessionId: body.linkSessionId ?? null,
    });
  }

  @Post('items/:itemId/sync-accounts')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Re-fetches the item accounts from Plaid',
    description: 'Idempotent: matches by persistent_account_id to avoid duplicating cards.',
  })
  async syncAccounts(@CurrentUser() userId: string, @Param('itemId') itemId: string) {
    return this.items.syncAccounts(userId, itemId);
  }
}
