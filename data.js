// 준비 항목과 입력칸, 기본 할 일 목록. 항목을 늘리거나 칸을 바꿀 때는 이 파일만 고치면 됩니다.
'use strict';

// 입력칸 종류(type): datetime 날짜+시간 / date 날짜 / money 금액 / count 개수 / text 글자
// money 칸은 자동으로 합계에 더해집니다. times를 적으면 그 개수만큼 곱해서 더합니다.
const CATEGORIES = [
  { id: 'venue', name: '예식장', hint: '장소, 시간, 대관료, 식대', single: true, fields: [
    { key: 'when', label: '예식 일시', type: 'datetime' },
    { key: 'hall', label: '대관료', type: 'money' },
    { key: 'meal', label: '식대 (1인)', type: 'money', times: 'guests' },
    { key: 'guests', label: '보증 인원', type: 'count', unit: '명' },
    { key: 'extra', label: '기타 비용 (꽃장식, 음주류 등)', type: 'money' },
    { key: 'parking', label: '주차·교통', type: 'text' },
  ] },
  { id: 'studio', name: '스튜디오', hint: '촬영 일시, 촬영비, 원본·앨범', fields: [
    { key: 'when', label: '촬영 일시', type: 'datetime' },
    { key: 'shoot', label: '촬영비', type: 'money' },
    { key: 'files', label: '원본·보정본', type: 'money' },
    { key: 'album', label: '앨범·액자 추가금', type: 'money' },
    { key: 'includes', label: '포함 내용 (의상 수, 콘셉트 등)', type: 'text' },
  ] },
  { id: 'dress', name: '드레스·예복', hint: '피팅 일시, 대여료, 헬퍼비', fields: [
    { key: 'when', label: '피팅·가봉 일시', type: 'datetime' },
    { key: 'dress', label: '드레스 대여료', type: 'money' },
    { key: 'suit', label: '예복', type: 'money' },
    { key: 'fitting', label: '피팅비', type: 'money' },
    { key: 'helper', label: '헬퍼비', type: 'money' },
  ] },
  { id: 'makeup', name: '헤어·메이크업', hint: '예약 일시, 신랑·신부, 혼주', fields: [
    { key: 'when', label: '예약 일시', type: 'datetime' },
    { key: 'couple', label: '신랑·신부', type: 'money' },
    { key: 'parents', label: '혼주', type: 'money' },
    { key: 'early', label: '얼리스타트 등 추가금', type: 'money' },
  ] },
  { id: 'snap', name: '본식 스냅·영상', hint: '사진, 영상, 추가금', fields: [
    { key: 'when', label: '촬영 일시', type: 'datetime' },
    { key: 'photo', label: '사진', type: 'money' },
    { key: 'video', label: '영상', type: 'money' },
    { key: 'extra', label: '추가금', type: 'money' },
  ] },
  { id: 'gifts', name: '예물·예단', hint: '반지, 예단, 방문 일정', fields: [
    { key: 'when', label: '방문·수령 일시', type: 'datetime' },
    { key: 'ring', label: '반지·예물', type: 'money' },
    { key: 'yedan', label: '예단', type: 'money' },
  ] },
  { id: 'invite', name: '청첩장', hint: '종이 청첩장, 모바일 청첩장', fields: [
    { key: 'when', label: '수령 일시', type: 'datetime' },
    { key: 'each', label: '장당 가격', type: 'money', times: 'copies' },
    { key: 'copies', label: '수량', type: 'count', unit: '장' },
    { key: 'mobile', label: '모바일 청첩장', type: 'money' },
  ] },
  { id: 'trip', name: '신혼여행', hint: '항공, 숙소, 현지 경비', fields: [
    { key: 'when', label: '출발 일시', type: 'datetime' },
    { key: 'back', label: '돌아오는 날', type: 'date' },
    { key: 'flight', label: '항공', type: 'money' },
    { key: 'stay', label: '숙소', type: 'money' },
    { key: 'spend', label: '현지 경비', type: 'money' },
  ] },
  { id: 'home', name: '신혼집·혼수', hint: '가전, 가구, 입주·배송', fields: [
    { key: 'when', label: '입주·배송 일시', type: 'datetime' },
    { key: 'appliance', label: '가전', type: 'money' },
    { key: 'furniture', label: '가구', type: 'money' },
    { key: 'extra', label: '기타', type: 'money' },
  ] },
];

// 사용자가 직접 추가한 항목에 쓰는 칸
const CUSTOM_FIELDS = [
  { key: 'when', label: '일시', type: 'datetime' },
  { key: 'cost', label: '비용', type: 'money' },
  { key: 'extra', label: '추가 비용', type: 'money' },
];

// 할 일 묶음: days = 예식 며칠 전
const PHASES = [
  { days: 365, label: '1년 전' },
  { days: 270, label: '9개월 전' },
  { days: 180, label: '6개월 전' },
  { days: 90, label: '3개월 전' },
  { days: 30, label: '한 달 전' },
  { days: 7, label: '일주일 전' },
  { days: 0, label: '예식 당일' },
];

const DEFAULT_TASKS = [
  [365, '양가 인사와 상견례'], [365, '전체 예산 정하기'], [365, '예식장 둘러보고 계약하기'],
  [270, '스튜디오, 드레스, 메이크업 알아보기'], [270, '본식 스냅·영상 예약하기'], [270, '신혼여행지 정하기'],
  [180, '항공권과 숙소 예약하기'], [180, '여권 유효기간 확인하기'], [180, '신혼집 알아보기'],
  [90, '스튜디오 촬영하기'], [90, '예물 고르기'], [90, '예복 맞추기'], [90, '청첩장 고르고 주문하기'],
  [30, '청첩장 돌리기'], [30, '사회자, 축가, 주례 확정하기'], [30, '드레스 최종 가봉'], [30, '식전 영상과 음악 준비하기'],
  [7, '예식장에 보증 인원 최종 확인하기'], [7, '잔금 정리하기'], [7, '축의금 받을 사람, 가방순이 부탁하기'], [7, '신혼여행 짐 싸기'],
  [0, '반지, 신분증, 예복 챙기기'],
];
