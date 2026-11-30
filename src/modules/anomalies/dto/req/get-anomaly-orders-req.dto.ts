import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { INVALID_REQUEST_MESSAGE } from '../../../../common/constants/validation.constants.js';
import { GetOrdersReqDto } from '../../../orders/dto/req/get-orders-req.dto.js';
import { OrderListStatus } from '../../../orders/orders.constants.js';

/** 의심 계좌 주문 목록. 회원 주문 목록과 같은 조건이고, 기본은 전체 주문이다. */
export class GetAnomalyOrdersReqDto extends GetOrdersReqDto {
  @ApiPropertyOptional({
    description:
      'OPEN 미체결(접수, 일부 체결) / DONE 완료(전부 체결, 취소) / ALL 전체',
    enum: OrderListStatus,
    default: OrderListStatus.ALL,
  })
  @IsOptional()
  @IsEnum(OrderListStatus, { message: INVALID_REQUEST_MESSAGE })
  override status: OrderListStatus = OrderListStatus.ALL;
}
