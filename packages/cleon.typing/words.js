// What a test is made of, by language: `words` (common words, lower case, drawn at random) and
// `lines` (proverbs, typed as written, capitals and commas included). Vietnamese is written
// precomposed (NFC), each syllable a word of its own, as a space parts them. The proverbs are
// folk sayings, nobody's. Loaded first; the only global is TYPING_WORDS.
const TYPING_WORDS = (() => {
  "use strict";
  const list = (text) => [...new Set(text.trim().split(/\s+/))];
  return {
    en: {
      words: list(`
        the be to of and a in that have it for not on with he as you do at this but his by from
        they we say her she or an will my one all would there their what so up out if about who
        get which go me when make can like time no just him know take people into year your good
        some could them see other than then now look only come its over think also back after use
        two how our work first well way even new want because any these give day most us word find
        long down side been call water each more write number sound place little live where much
        before move right old same tell follow show form three small set put end does another
        large must big such turn here why ask went men read need land different home hand picture
        try kind again change play spell air away house point page letter mother answer found
        study still learn should world high every near add food between own below country plant
        last school father keep tree never start city earth eye light thought head under story
        left few while along might close something seem next hard open example begin life always
        those both paper together group often run important until children river car feet care
        second book carry took science eat room friend began idea fish mountain stop once base
        hear horse cut sure watch color face wood main enough plain girl usual young ready above
        ever red list though feel talk bird soon body dog family direct leave song door black
        short class wind question happen complete ship area half rock order fire south problem
        piece told knew pass since top whole king space heard best hour better true during
        hundred five remember step early hold west ground interest reach fast sing listen six
        table travel less morning ten simple several toward war lay against pattern slow center
        love person money serve appear road map rain rule pull cold notice voice unit power town
        fine certain fly fall lead cry dark machine note wait plan figure star box field rest
        correct able done beauty drive stood contain front teach week final gave green quick
        develop ocean warm free minute strong special mind behind clear produce fact street
        nothing course stay wheel full force blue object decide surface deep moon island foot
        system busy test record boat common gold possible plane age dry wonder laugh thousand ago
        ran check game shape hot miss brought heat snow bring yes fill east paint language among
      `),
      lines: [
        "A journey of a thousand miles begins with a single step.",
        "Actions speak louder than words.",
        "Practice makes perfect.",
        "Better late than never.",
        "The early bird catches the worm.",
        "Where there is a will, there is a way.",
        "Rome was not built in a day.",
        "Slow and steady wins the race.",
        "A stitch in time saves nine.",
        "Look before you leap.",
        "Well begun is half done.",
        "Many hands make light work.",
        "Honesty is the best policy.",
        "Two heads are better than one.",
        "When in Rome, do as the Romans do.",
        "Do not count your chickens before they hatch.",
        "A picture is worth a thousand words.",
        "Fortune favors the bold.",
        "Knowledge is power.",
        "Time and tide wait for no man.",
        "The pen is mightier than the sword.",
        "Every cloud has a silver lining.",
        "Still waters run deep.",
        "Strike while the iron is hot.",
        "Birds of a feather flock together.",
        "Haste makes waste.",
        "Necessity is the mother of invention.",
        "No pain, no gain.",
        "Out of sight, out of mind.",
        "Easy come, easy go.",
        "All that glitters is not gold.",
        "You reap what you sow.",
        "A friend in need is a friend indeed.",
        "Do not judge a book by its cover.",
        "If at first you do not succeed, try, try again.",
        "The best things in life are free.",
        "Curiosity killed the cat.",
        "Great minds think alike.",
        "Better safe than sorry.",
        "An apple a day keeps the doctor away.",
      ],
    },
    vi: {
      words: list(`
        và của là có không người những một trong được cho với này đã các để anh ra cũng khi về
        như đến nhiều nhưng lại năm làm sau từ nói mình rất còn thì phải trên hai đó nào hơn đi
        biết việc mới vào ngày nếu thấy bạn họ ông bà chỉ nước tôi em con nhà nên lúc vì đang sẽ
        theo đây thế gì ai cả lên xuống ngoài giữa trước cùng bằng qua mà hay hoặc rồi nữa thật
        quá lắm đều vẫn chưa đâu sao bao giờ hôm nay mai tuần tháng sáng trưa chiều tối đêm thời
        gian đường phố xe máy tàu bay trời đất núi sông biển gió mưa nắng mây hoa lá cây cỏ chim
        cá mèo chó trâu bò gà vịt cơm gạo bánh trái rau thịt muối sữa trà phê ăn uống ngủ chơi
        học đọc viết nghe nhìn hỏi trả lời nghĩ nhớ quên yêu thương vui buồn khóc cười giận sợ
        mong muốn cần thích ghét giúp đỡ gặp chào cảm ơn xin lỗi tiếng việt chữ số tên tuổi quê
        thành làng xã huyện tỉnh trường lớp thầy cô sách vở bút bàn ghế cửa sổ phòng bếp sân
        vườn chợ quán tiệm tiền giá mua bán đổi công ty nghề thợ tính điện thoại mạng tin báo
        phim nhạc bài hát tranh ảnh màu đỏ xanh vàng trắng đen tím hồng nâu lớn nhỏ dài ngắn cao
        thấp rộng hẹp nặng nhẹ nhanh chậm sớm muộn gần xa cũ tốt xấu đẹp khó dễ đúng sai giàu
        nghèo khỏe yếu trẻ già đầu mắt tai mũi miệng tay chân tim lòng sức bệnh thuốc bác sĩ gia
        đình cha mẹ chị bè hàng xóm khách chủ đông tây nam bắc xuân hạ thu mở đóng bắt kết thúc
        tiếp tục thay phát triển kinh tế hội văn hóa lịch sử khoa giáo dục chính phủ luật quyền
        tự do hòa bình độc lập hạnh phúc
      `),
      lines: [
        "Có công mài sắt, có ngày nên kim.",
        "Ăn quả nhớ kẻ trồng cây.",
        "Uống nước nhớ nguồn.",
        "Gần mực thì đen, gần đèn thì sáng.",
        "Đi một ngày đàng, học một sàng khôn.",
        "Tốt gỗ hơn tốt nước sơn.",
        "Một cây làm chẳng nên non, ba cây chụm lại nên hòn núi cao.",
        "Thất bại là mẹ thành công.",
        "Học thầy không tày học bạn.",
        "Không thầy đố mày làm nên.",
        "Chớ thấy sóng cả mà ngã tay chèo.",
        "Lá lành đùm lá rách.",
        "Thương người như thể thương thân.",
        "Bầu ơi thương lấy bí cùng, tuy rằng khác giống nhưng chung một giàn.",
        "Công cha như núi Thái Sơn, nghĩa mẹ như nước trong nguồn chảy ra.",
        "Một con ngựa đau, cả tàu bỏ cỏ.",
        "Nhiễu điều phủ lấy giá gương, người trong một nước phải thương nhau cùng.",
        "Trăm nghe không bằng một thấy.",
        "Chậm mà chắc.",
        "Có chí thì nên.",
        "Kiến tha lâu cũng đầy tổ.",
        "Năng nhặt chặt bị.",
        "Nước chảy đá mòn.",
        "Muốn biết phải hỏi, muốn giỏi phải học.",
        "Học ăn, học nói, học gói, học mở.",
        "Tiên học lễ, hậu học văn.",
        "Lời nói chẳng mất tiền mua, lựa lời mà nói cho vừa lòng nhau.",
        "Ở hiền gặp lành.",
        "Gieo gió gặt bão.",
        "Đói cho sạch, rách cho thơm.",
        "Giấy rách phải giữ lấy lề.",
        "Cái nết đánh chết cái đẹp.",
        "Ăn cây nào rào cây ấy.",
        "Một nghề cho chín còn hơn chín nghề.",
        "Trăm hay không bằng tay quen.",
        "Vạn sự khởi đầu nan.",
        "Chị ngã em nâng.",
        "Anh em như thể tay chân, rách lành đùm bọc, dở hay đỡ đần.",
        "Khôn ngoan đối đáp người ngoài, gà cùng một mẹ chớ hoài đá nhau.",
        "Đường dài mới biết ngựa hay, ở lâu mới biết con người phải chăng.",
        "Thuốc đắng dã tật, sự thật mất lòng.",
        "Mưa dầm thấm lâu.",
        "Chim có tổ, người có tông.",
        "Con hơn cha là nhà có phúc.",
        "Đoàn kết thì sống, chia rẽ thì chết.",
        "Việc hôm nay chớ để ngày mai.",
        "Trèo cao ngã đau.",
        "Dục tốc bất đạt.",
        "Im lặng là vàng.",
        "Xa mặt cách lòng.",
      ],
    },
  };
})();
