import { Module } from '@nestjs/common';
import { AdminActivityLogsModule } from '../admin-activity-logs/admin-activity-logs.module.js';
import { AnomaliesModule } from '../anomalies/anomalies.module.js';
import { ChartsModule } from '../charts/charts.module.js';
import { FilesModule } from '../files/files.module.js';
import { MatchingModule } from '../matching/matching.module.js';
import { SearchHistoriesModule } from '../search-histories/search-histories.module.js';
import {
  AdminStockImagesController,
  StockImagesController,
} from './stock-images.controller.js';
import { StockImagesService } from './stock-images.service.js';
import { StocksAdminController } from './stocks-admin.controller.js';
import { StocksAdminService } from './stocks-admin.service.js';
import { StocksController } from './stocks.controller.js';
import { StocksService } from './stocks.service.js';
import { WishlistsController } from './wishlists.controller.js';
import { StockCodesService } from './stock-codes.service.js';

@Module({
  imports: [
    SearchHistoriesModule,
    ChartsModule,
    MatchingModule,
    AdminActivityLogsModule,
    AnomaliesModule,
    FilesModule,
  ],
  controllers: [
    StocksController,
    WishlistsController,
    StocksAdminController,
    StockImagesController,
    AdminStockImagesController,
  ],
  providers: [
    StocksService,
    StocksAdminService,
    StockCodesService,
    StockImagesService,
  ],
  exports: [StockCodesService],
})
export class StocksModule {}
