import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsInt, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { AuthGuard, CurrentUser } from '../auth/auth.guard';
import { TransactionsService } from '../transactions/transactions.service';
import { PlaidItemsService } from '../plaid/plaid-items.service';
import { CardsService, NICKNAME_MAX_LENGTH } from './cards.service';

export class AmountDto {
  /** Always in cents: the API never accepts decimal money amounts. */
  @IsInt()
  @Min(1)
  amountCents!: number;
}

export class NicknameDto {
  @IsString()
  @MinLength(1)
  @MaxLength(NICKNAME_MAX_LENGTH)
  nickname!: string;
}

@ApiTags('cards')
@Controller('cards')
@UseGuards(AuthGuard)
export class CardsController {
  constructor(
    private readonly cards: CardsService,
    private readonly transactions: TransactionsService,
    private readonly items: PlaidItemsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Every card, with usage already computed',
    description:
      'Used, effective limit, remaining and colour band are computed here so ' +
      'the app and the widget can never disagree. Each card also carries what ' +
      'Plaid actually returned, under `source`.',
  })
  async list(@CurrentUser() userId: string) {
    return this.cards.list(userId);
  }

  @Get(':cardId/transactions')
  @ApiOperation({
    summary: 'Recent transactions, newest first',
    description:
      'Paginated by cursor, not offset: the list takes inserts at the top all ' +
      'the time, and an offset would drop or repeat rows between pages.',
  })
  async transactionsFor(
    @CurrentUser() userId: string,
    @Param('cardId') cardId: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.transactions.listForCard(userId, cardId, {
      ...(limit === undefined ? {} : { limit: Number(limit) }),
      ...(cursor === undefined ? {} : { cursor }),
    });
  }

  @Put(':cardId/bank-limit')
  @HttpCode(204)
  @ApiOperation({
    summary: "Set the card's limit when the bank doesn't report it",
    description:
      'Used right after connecting, when Plaid returns no balances.limit. ' +
      'Has no effect once the bank starts reporting one — bank data always wins.',
  })
  async setBankLimit(
    @CurrentUser() userId: string,
    @Param('cardId') cardId: string,
    @Body() body: AmountDto,
  ): Promise<void> {
    await this.cards.setBankLimit(userId, cardId, body.amountCents);
  }

  @Put(':cardId/my-limit')
  @HttpCode(204)
  @ApiOperation({ summary: 'Set your own, lower limit for this card' })
  async setMyLimit(
    @CurrentUser() userId: string,
    @Param('cardId') cardId: string,
    @Body() body: AmountDto,
  ): Promise<void> {
    await this.cards.setMyLimit(userId, cardId, body.amountCents);
  }

  @Delete(':cardId/my-limit')
  @HttpCode(204)
  @ApiOperation({ summary: "Remove your own limit; the bar goes back to the bank's" })
  async clearMyLimit(
    @CurrentUser() userId: string,
    @Param('cardId') cardId: string,
  ): Promise<void> {
    await this.cards.clearMyLimit(userId, cardId);
  }

  @Put(':cardId/nickname')
  @HttpCode(204)
  @ApiOperation({ summary: 'Rename the card' })
  async setNickname(
    @CurrentUser() userId: string,
    @Param('cardId') cardId: string,
    @Body() body: NicknameDto,
  ): Promise<void> {
    await this.cards.setNickname(userId, cardId, body.nickname);
  }

  @Delete(':cardId/nickname')
  @HttpCode(204)
  @ApiOperation({ summary: "Go back to the bank's name for this card" })
  async clearNickname(
    @CurrentUser() userId: string,
    @Param('cardId') cardId: string,
  ): Promise<void> {
    await this.cards.clearNickname(userId, cardId);
  }

  @Delete(':cardId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Remove the card from the app',
    description:
      'Archives the card. When it was the last card of its bank connection, ' +
      'the connection is also removed at Plaid. Nothing changes at the bank.',
  })
  async remove(@CurrentUser() userId: string, @Param('cardId') cardId: string): Promise<void> {
    await this.items.removeCard(userId, cardId);
  }
}
