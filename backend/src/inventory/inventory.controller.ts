import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { InventoryService } from './inventory.service';

@Controller('api/admin/inventory')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class InventoryController {
  constructor(private readonly service: InventoryService) {}

  @Get('overview')
  overview() {
    return this.service.getOverview();
  }

  @Get('items')
  listItems() {
    return this.service.listItems();
  }

  @Get('items/:id')
  getItem(@Param('id') id: string) {
    return this.service.getItem(id);
  }

  @Post('items')
  createItem(@Body() body: any) {
    return this.service.createItem(body);
  }

  @Patch('items/:id')
  updateItem(@Param('id') id: string, @Body() body: any) {
    return this.service.updateItem(id, body);
  }

  @Get('transactions')
  listTransactions(@Query('itemId') itemId?: string) {
    return this.service.listTransactions(itemId);
  }

  @Post('transactions')
  applyTransaction(@Body() body: any, @Req() req: any) {
    return this.service.applyTransaction(body, req.user?.userId ?? req.user?.sub ?? null);
  }
}
